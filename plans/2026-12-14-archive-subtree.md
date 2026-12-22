# Archive subtree

## Context

organice cannot archive. In Emacs, `org-archive-subtree-default` (`C-c C-x
C-a`) moves the subtree at point to the archive file. organice only
recognises `.org_archive` as an Org file extension
(`orgFileExtensions` in `src/lib/org_utils.js`).

Both rows of the header action drawer are full (six icons each), so there
is no room for another button.

## Decisions

- **Trigger:** long-press on the refile button of the header action
  drawer. A short tap still opens the refile modal. Precedent: long-press
  on the plus button duplicates the header (`iconWithFFClickCatcher` with
  `onLongPress` in `HeaderActionDrawer`).
- **Behaviour:** the Emacs default, `org-archive-location` =
  `%s_archive::`. Custom locations (`#+ARCHIVE:`, the `:ARCHIVE:` property,
  `org-archive-location`) are out of scope and are ignored.
- **Undo:** archiving is undone and redone with the undo and redo
  buttons, through the normal history, without code that is special to
  archiving. This needs the history to handle actions that change
  several files; that is the plan `2026-12-14-undo-across-files.md`,
  whose pull request this one is stacked on.
- **Order of the pushes:** the archive action itself puts the header
  into the remote archive file before it leaves the source file. Undo
  and redo push the two files in parallel, like a refile to another
  file (agreed with the user).

## Behaviour to match

For a header in `dir/todo.org`:

1. The subtree (header and all subheaders) is removed from `todo.org`.
2. It is appended at the end of `dir/todo.org_archive`, promoted so that
   the archived header is at level 1; the subheaders keep their relative
   levels.
3. The archived header (not its subheaders) gets these properties, in
   this order, like `org-archive-save-context-info`:
   - `ARCHIVE_TIME`: now, as `2026-12-14 Mon 10:00` (inactive timestamp
     format without brackets).
   - `ARCHIVE_FILE`: the path of the source file as organice knows it.
   - `ARCHIVE_OLPATH`: the titles of the ancestors joined with `/`; left
     out for a top-level header.
   - `ARCHIVE_CATEGORY`: the `CATEGORY` of the header (property,
     inherited, or `#+CATEGORY:`) if organice can determine it, otherwise
     the file name without extension.
   - `ARCHIVE_TODO`: the TODO keyword; left out when there is none.
   - `ARCHIVE_ITAGS`: the tags inherited from ancestors, separated by
     spaces; left out when there are none.
   An existing property of the same name is replaced.
4. The header's own tags, planning items, logbook and description stay
   as they are. The TODO state is not changed (`org-archive-mark-done` is
   nil by default).
5. A new archive file starts with the preamble Emacs writes
   (`#    -*- mode: org -*-`, blank lines, `Archived entries from file
   <path>`). organice parses and exports it unchanged (tested).

## Approach

This is the design as it stands after three reviews and the user's test
of the first TestFlight build. "History of this plan" at the end says
what changed on the way.

### Reducer

`ARCHIVE_SUBTREE` in `src/reducers/org.js`, with `sourcePath`,
`sourceHeaderId`, `targetPath`, `archiveTime` (passed in by the action, so
the reducer stays pure). It moves the subtree to the end of the target
file at level 1 and sets the `ARCHIVE_*` properties.
`determineAffectedFiles` returns both paths, so both files are dirty.
No header stays selected or narrowed that is gone from its file. The
former parent's statistics cookie is updated.

`ARCHIVE_SUBTREE` is in `UNDOABLE_ACTIONS`.

### Action: push first, move afterwards

`archiveHeader(path, headerId)` in `src/actions/sync_backend.js` (it
needs `pushBackup` and the loading of files from there; `org.js` has the
plain action creator `archiveSubtree`):

1. `archivePath = path + '_archive'`. An archive action is a sync of the
   archive file: it starts once no sync of the archive file and no other
   archive action into it runs (`base.isLoading` has no `archivePath`)
   and marks `archivePath` as loading until it ends, also on failures
   and thrown errors, so that `doSync` defers other syncs of the archive
   file meanwhile, as it does while one of its own syncs runs. The
   deferred sync runs afterwards and finds the file clean, or pushes its
   unsynced changes with the normal conflict check.
2. Refuse while offline, also with a local copy of the archive file:
   "Not archived. Archiving needs a connection."
3. Bring the archive file up to date with the back-end, without changing
   the opened file: a clean copy is fetched and parsed again; a copy
   with unsynced changes is pushed first, and only if the remote file
   did not change since its last sync. A file that the back-end reports
   as missing is created (all four clients have `createFile`); "not
   found" is told apart from other errors on each back-end, and any
   other error stops the archiving. An existing archive file is never
   replaced by a new one, and the new one does not replace unsynced
   changes in the store.
4. Compute the archive file after the move without changing the store
   (the org reducer on the current state) and push that text, only if
   the remote archive file did not change since its last sync.
5. Only when the push succeeded: if the header was edited meanwhile, go
   back to step 4 with the edited header, because the edit can already
   be in the remote source file. Else dispatch `ARCHIVE_SUBTREE` with
   the same `archiveTime`, mark the archive file clean with the new
   `lastSyncAt`, store its local copy. The source file is dirty and
   syncs like after any edit.
6. The header is only moved into the archive file that the pushed text
   was computed from (the same `headers` and `linesBeforeHeadings`
   objects in the store). With step 1, no other sync of the archive file
   runs meanwhile. The store can still have other contents by then: the
   archive file was edited, or undo went back to a version from before
   its unsynced changes were pushed in step 3. Then the header stays in
   the source file and a message says that the header is in both files.
   The server has a version that the store does not, so `lastSyncAt` of
   the archive file is set to 5 seconds before the push started (the
   clock tolerance of `doSync`): its next sync sees the pushed version
   as a change on the server and pulls it, or shows the conflict dialog
   when the archive file has unsynced changes. Keeping the `lastSyncAt`
   of the refresh, which lies 5 seconds ahead, would let a push that
   finished within those 5 seconds go unnoticed, and the next sync of
   the edited archive file would overwrite it.
7. Any failure before the header is moved: "Not archived. <reason>",
   nothing changes in organice.

Result: the header is never missing from both remote files because of
the archive action; at worst it is in both.

For a static file (the sample) there is no back-end: the archive file is
added in memory, then `ARCHIVE_SUBTREE` is dispatched.

### Undo and redo

With the plan `2026-12-14-undo-across-files.md` in place, nothing in the
history is special to archiving:

- Refreshing the archive file in step 3 parses it, and loading a file
  resets the history (declared in the configuration of `undoable`).
  Creating the archive file resets it as well. So `past` is empty when
  `ARCHIVE_SUBTREE` is dispatched, unless the user edited during the
  upload; those edits are ordinary history steps on the same loaded
  files.
- `ARCHIVE_SUBTREE` is an undoable action. Undo restores both files as
  they were right before the move. The sync bookkeeping is not rewound;
  both files are marked as changed, stored locally and, with live sync,
  pushed with the normal conflict check. Redo does the reverse.
- All `clearHistory()` calls in the archive code are removed, as is
  everything else that was written around the old undo: check
  `applyArchive`, the static branch, and the test "does not offer to
  undo archiving".
- If the dirty archive file was pushed first in step 3 (no parse), the
  history is not reset; that is correct, the loaded files did not
  change.

Results (unit tests under `archiveHeader` › `undo and redo` in
`src/actions/archive.unit.test.js`, e2e in `archive.spec.js` and
`header-actions.spec.js`):

- Undo and redo need no change to the history of the undo branch.
  `past` after archiving has one entry; its archive file has the same
  `headers` as the one the pushed text was computed from (not the same
  file object: the refresh sets `lastSyncAt` and `isDirty` after the
  parse, which are not history steps).
- **The guard of step 6 compared the file object.** Undo of an edit
  during the upload restores the state right after the refresh, and the
  history then sets the current sync bookkeeping on it, so the archive
  file is a new object with the same contents. The guard took it for a
  changed file and left the header in both files. It now compares
  `headers` and `linesBeforeHeadings`; a pulled or edited archive file
  still has other objects there.
- On the sample, the archive file is created once (`ADD_NEW_FILE`) and
  not loaded again, so every archive action there can be undone; in
  files on a back-end only the last one. The tutorial no longer says
  so (see `plans/2026-12-15-tutorial-first-documentation.md`); the e2e
  test on the sample undoes two archive actions.
- Undo on the sample has no button without signing in; the e2e test
  and the tutorial use the keyboard shortcut (`Ctrl+/`, with a header
  selected).
- **Review: archiving right after undoing an archive could lose a
  header.** Undo pushes the archive file through live sync; the archive
  action uploaded it without looking at that sync, and syncs did not
  know about the archive action. With the undo's upload slow, the
  archive file with the new header went through first and was then
  overwritten by the undo's upload: the header was on neither server
  file. Reproduced in a unit test with uploads answered out of order.
  When the undo's upload had arrived but was not answered yet, the
  archive action refused with "…was changed elsewhere". Fixed by
  step 1: the archive action waits for the running sync and is itself
  a sync of the archive file.
- **Review: step 6 kept `lastSyncAt` of the refresh.** See step 6; the
  test edits the archive file during the upload and expects the
  conflict dialog, without setting `lastSyncAt` by hand.
- **Review: the archive tests depended on their order.** Debounced
  syncs and saves and the queue of archive actions are kept per path
  for the whole test file, so every test uses paths of its own, and the
  store starts with a history of its own state (`newHistory`).
- The in-memory back-end of the archive tests now sets the modification
  time on every write, like the one of the undo tests.

### Interleavings of an archive action with other syncs

Two requests that write the same file and are in progress at the same
time can arrive on the server in the wrong order. The older contents then
replace the newer ones, and both requests report success, so the file
counts as synced. Pushes compare modification times before the upload,
never during it, so the only protection is to have one writer per file.
That was the idea of `base.isLoading`, but it had gaps:

- The sync button (and coming back online, which does the same) ignored
  the flag, and ended it when its own request was done, while others were
  still in progress.
- A failed download or creation of a file ended the flag of a sync that
  it did not start.
- A download does not take part in the flag at all, and replaced the file
  in the store with an answer from before the last sync.

What can meet an archive action of header A (unit tests in
`src/actions/archive.unit.test.js`, most under `with slow requests`;
every "loss" was reproduced there before the fix):

| Meanwhile | Before | Now |
|---|---|---|
| Sync button during the push of the archive file's unsynced changes | loss of A | safe |
| Sync button pressed twice before archiving | loss of A | safe |
| Archive file edited and synced with the button during the push with A | loss of the edit | A in both files, dialog for the edit |
| Source file synced with the button while an older push of it runs | loss of the newer edit, A in both files | safe |
| Live sync after an edit of the source file | safe | safe |
| Live sync after an edit of the archive file | A in both files, dialog | same |
| A edited during the push, next push of the archive file fails | the edit left the remote source file and was only in organice, unsynced | A stays in the source file until the server has the edit |
| Second archive action, also with the sync button in between | safe (queue) | safe (loading flag) |
| Undo during the push | safe or A in both files | same |
| Redo and sync button while the undo is pushed | loss of A | safe |
| Pull on return to the foreground | safe | safe |
| Opening the archive file, answered after archiving | loss of A with the next edit of the archive file | safe |
| Opening the archive file fails, then an edit of it | loss of the edit | A in both files, dialog for the edit |
| Header refiled to the archive file while organice creates it again (gone from the server) | loss of the refiled header | "Not archived", the header stays unsynced |
| A request of the archive action fails, also when it arrived | nothing moved, or A in both files | same |

The fix:

- `doSync` has no exception for the sync button any more. A file that is
  already being synced is synced again afterwards. Only the sync or
  archive action that marked a file as loading ends that, once the
  back-end has answered.
- A download is dropped in favour of a normal sync when the file was
  loaded or edited since the request.
- When A was edited during the push, the archive file is pushed again
  before A leaves the source file.
- The new archive file does not replace one with unsynced changes in the
  store.
- The queue of archive actions is gone: the loading flag does its job.
  Two archive actions that both wait for another sync can therefore end
  up in either order in the archive file.

Why A cannot be in neither file: A leaves the source file in the store
only when the server has confirmed the archive file with exactly the A
that the store has. Until then every push of the source file contains A.
At that moment no other push of the archive file is in progress, and none
can start before the archive file in the store has A. So every later push
of the archive file contains A, unless the user undoes the archiving or
changes A. Undo has its own limitation, see below.

The sync button got its exception in 2020, because a sync that iOS
stopped in the background never ended (#252). A request that never
settles now blocks the syncs of that file until organice is loaded again;
its unsynced changes are kept in the local copy. Since then, Dropbox
reads and WebDAV uploads report their errors, and iOS answers a stopped
request with "Load failed" on return.

### Rebase onto the undo branch

The branch is rebased onto `fix/undo-across-files`. Commits and parts
that the undo plan replaces are dropped, not kept next to it:

- `fix: Force the push only of the file whose sync is deferred`
  (`doSync` no longer forces at all).
- The change to the overrides of `ActionCreators.undo`/`redo` in
  `fix: Don't archive into an archive file that changed during the
  push` (the overrides are gone).
- The pull request's base becomes `fix/undo-across-files`; GitHub moves
  it to `master` when that one is merged.

### UI

`HeaderActionDrawer`: `onLongPress` on the refile icon, tooltip "Refile
this header to another header (long-press to archive)". After archiving,
a message names the archive file.

Long-press with a finger (all long-press icons): the `touchend` of a
long-press is cancelled through a listener on the touched element, so
the browser emulates no click that would also run the tap action; mouse
events within 1s of a touch are ignored; the long-press is cancelled
when the finger moves more than 10px or anything scrolls; the flag is
reset when the touch ends or is cancelled, so the next tap works.

### Other fixes on this branch

Found by the reviews, needed for the guarantees above:

- WebDAV `uploadFile` resolved before the upload finished and swallowed
  errors.
- GitLab treated a refused commit as saved; GitLab and Forgejo now tell
  a missing file from other errors, without changing when a directory
  listing signs the user out.
- Headers in `*.org_archive` files produce no notifications, unless a
  file setting includes the file.
- Loaded files with unsynced edits that are not open are synced on
  startup and on return to the app.

### Tutorial and documentation

See `plans/2026-12-15-tutorial-first-documentation.md`.

## Verification

- Reducer: unit tests against fixtures made by `emacs --batch -Q`
  (`test_helpers/fixtures/archive/generate.sh`).
- Action: the unit tests in `src/actions/archive.unit.test.js` under
  `archiveHeader`, with a back-end that updates `lastModifiedAt` on every
  write, plus the undo and redo cases listed above.
- e2e with the WebDAV mock (`e2e/tests/authenticated/archive.spec.js`):
  new and existing archive file, failing upload, and archive followed by
  undo (remote source has the header again, remote archive
  file does not). On the sample (`header-actions.spec.js`): long-press
  with mouse and finger, and undo.
- `CI=true yarn test`, `yarn lint`, `npx prettier --check`, `yarn
  test:e2e` (see "Running tests" in `AGENTS.md`); the other browsers run
  in CI.
- On an iPhone through TestFlight, by the user: long-press, undo, redo.

## Findings: what Emacs does

Decided by test (`emacs --batch -Q`, Emacs 31.1, Org of Emacs 31.1;
`test_helpers/fixtures/archive/generate.sh` makes the expected files):

- **Preamble (point 5):** organice parses and exports the Emacs preamble
  unchanged. A new archive file is created on the back-end with
  `#    -*- mode: org -*-\n\n\nArchived entries from file <path>\n\n`;
  archiving then adds the newline Emacs inserts before the subtree. An
  existing but empty archive file gets the mode line only, like Emacs.
- **Separator:** Emacs inserts a newline at the end of the archive file
  before every subtree, so entries are separated by one blank line
  (two if the file already ended with one). organice appends that
  newline to the description of the last header (or to the lines before
  the first header).
- **Tags:** Emacs re-aligns the tags of every header whose level changes
  (the subtree promoted to level 1), and leaves a top-level header as it
  is. organice trims the whitespace before the tags of the moved headers
  when their level changes, so the export aligns them at column 77.
- **Properties:** an existing `ARCHIVE_*` property is replaced in place;
  new ones are appended in the order time, file, olpath, category, todo,
  itags. Empty values are left out.
- **`ARCHIVE_OLPATH`:** titles without priority, statistics cookies and
  `COMMENT`; links show their description; joined with `/`.
- **`ARCHIVE_ITAGS`:** `#+FILETAGS:` first, then the tags of the
  ancestors from the top, without the header's own tags. Of a repeated
  tag, the last occurrence is kept (`itags_source.org`: `ft a b ft`
  becomes `a b ft`).
- **`ARCHIVE_CATEGORY`:** the `CATEGORY` property (inherited), else the
  last `#+CATEGORY:` line of the file, else the file name without
  extension.
- **Statistics cookies** of the former parent are updated, as Emacs does.
- The comparison uses `org-adapt-indentation` nil (the Emacs default)
  and organice's export without indentation. With indentation, organice
  indents the drawers of the archived header for level 1, as Emacs does
  with `org-adapt-indentation` t.

## Known limitations

- Body text is not re-indented when the level changes; Emacs with
  `org-adapt-indentation` t shifts body lines that are all indented.
- organice cannot tell a file without a final newline apart; Emacs then
  adds no blank line before the archived subtree.
- A document-level property drawer (before the first header) is not used
  for `ARCHIVE_CATEGORY`.
- Between the "not found" and the creation of the archive file, another
  client could create it; Dropbox and WebDAV would overwrite it then.
- "Did the remote file change since the last sync" compares the remote
  modification time with `lastSyncAt`, which is set to 5 seconds after a
  push or pull, as `doSync` does. A change by another client within
  those 5 seconds goes unnoticed. On GitLab and Forgejo, the
  modification time is the date of the last commit of the file, with
  the same semantics as in `doSync`.
- Between the check and the write of the archive file, another client
  can still change it (no conditional write on any back-end).
- Archiving in a file on a back-end starts the undo history again (the
  archive file is loaded or created): only the last archive action can
  be undone, and no edit before it. Not when the archive file had
  unsynced changes, which are pushed instead of loading it. In the
  sample, the archive file is created once, so every archive action
  there can be undone.
- When the header leaves its file during the upload (deleted or
  refiled), the pushed archive file is loaded, which resets the
  history. After a refile, the header is then in the refile target and
  in the archive file.
- A push that failed for organice but reaches the server later, after a
  newer push, still overwrites that one. Only conditional writes on the
  back-ends could prevent this.
- The archive action waits for a running sync of the archive file by
  checking every 250 ms, as `doSync` re-queues itself through its
  debounced sync.
- Undo and redo of an archive push the two files in parallel. If the
  push of one file fails or runs into a conflict while the other goes
  through, the header can be missing from both remote files until the
  failed file is synced; it is still in organice. Choosing "pull" in
  the conflict dialog of that file then discards it.

## History of this plan

- **First version:** the header was moved in the store and both files
  were left to live sync. A first review reproduced a loss: a loaded
  archive file could be an outdated local copy, and archiving into it
  overwrote the remote file or was lost with "pull". Since then
  archiving always refreshes the archive file and needs a connection.
- **Second version:** the move happened locally, then the archive file
  was pushed before the source. A second review showed that other syncs
  (an edit right after, a queued sync, startup) push the source first.
  Since then the archive file is pushed before anything changes in the
  store.
- **Third review**, after the rebase onto `master` for the limits on
  local test runs (#1163): undo or a sync during the upload could
  replace the archive file in the store (step 6 fixes that); after a
  long-press with a finger the next tap did nothing.
- **Undo:** archiving first cleared the history, because undo pushed
  only the opened file, with a forced push, and the history did not
  know about file loads. The user tested the first TestFlight build
  (202612141642) and asked for undo, through the history and without
  special cases. That became the plan `2026-12-14-undo-across-files.md`
  and the section "Undo and redo" here.
