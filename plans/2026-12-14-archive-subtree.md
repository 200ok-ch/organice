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
   <path>`), provided organice parses and exports it unchanged. If it
   does not, the new file holds the archived headers only. Decide by
   test, and note the outcome here.

## Approach

### Reducer

`ARCHIVE_SUBTREE` in `src/reducers/org.js`, with `sourcePath`,
`sourceHeaderId`, `targetPath`, `archiveTime` (passed in by the action, so
the reducer stays pure and testable). It reuses the helpers of
`refileSubtree` (`moveItemAcrossFiles`, `subheadersOfHeaderWithId`), but
appends at the end of the target file at level 1 instead of below a
target header, and sets the `ARCHIVE_*` properties before the move, while
the ancestors are still reachable. `determineAffectedFiles` returns both
paths, as for `REFILE_SUBTREE`, so both files become dirty and live sync
pushes both.

After the move, no header of the source file may stay selected or
narrowed to a header that is gone.

### Action

A thunk `archiveSubtree(path, headerId)` in `src/actions/org.js`:

1. Refuse for static files (`STATIC_FILE_PREFIX`) unless the sample can
   hold a second file in memory; see "Tutorial" below.
2. `archivePath = path + '_archive'`.
3. Refuse while offline, even with a local copy of the archive file.
4. Always get the current remote archive file first, without changing the
   opened file, also when it is loaded already: a clean copy is fetched
   and parsed again; a dirty copy (loaded, or an unsynced local copy) is
   pushed first, and only if the remote file did not change since its
   last sync. When the back-end says the file does not exist, add it as a
   new file and create it on the back-end (all four clients have
   `createFile`). A "not found" must be told apart from other errors for
   each back-end; when in doubt, do not archive. Never overwrite an
   existing archive file with a new one.
5. If the archive file can be neither refreshed nor created (an error
   other than "not found", or a conflict that needs a decision), show
   "Not archived. <reason>" and leave the header where it is.
6. Compute the archive file after the move without changing the store:
   run the org reducer on the current state with `ARCHIVE_SUBTREE` and
   export the archive file of the result.
7. Push that text, only if the remote archive file did not change since
   its last sync. If the push fails: "Not archived. <reason>", nothing
   changes locally.
8. Only after the push succeeded, dispatch `ARCHIVE_SUBTREE` with the same
   `archiveTime`, mark the archive file clean with a new `lastSyncAt` and
   store its local copy. The source file is dirty and goes through live
   sync like after any edit.

Things to verify while implementing, not assumed here:

- What `parseFile`/`fetchFile` do to `path`, `lastSyncAt` and the undo
  history (`fetchFile` clears it). Loading the archive file must not
  switch the view or make the archive action impossible to undo in a
  confusing way: undo must either restore both files or not be offered.
- How `doSync` treats a loaded file that has no remote copy.
- That a second archive action, started while the archive file is still
  loading, does not load it twice or lose a header.

### UI

`HeaderActionDrawer`: `onLongPress: onArchiveHeader` on the refile icon,
tooltip "Refile this header to another header (long-press to archive)".
`Header` passes a handler that dispatches `archiveSubtree`. After
archiving, a short message names the archive file, like the messages of
sync.

### Tutorial

`sample.org` explains the long-press next to refile. The sample is a
static file without a sync back-end; if archiving there needs more than
an in-memory archive file, the tutorial describes the feature and the e2e
test runs against the WebDAV mock instead.

## Files to change

- `src/reducers/org.js`, `src/reducers/org.unit.test.js` (or the existing
  test file of the reducer)
- `src/actions/org.js`, `src/actions/sync_backend.js` if loading needs a
  helper there
- `src/components/OrgFile/components/Header/index.js`,
  `.../HeaderActionDrawer/index.js`
- `e2e/tests/` (new spec), `sample.org`
- `README.org` (new section with `CUSTOM_ID`), `changelog.org`
  (`* [2026-12-14 Mon]`, `** Added`, link to the pull request)

## Verification

- Unit tests of the reducer: top-level header; nested header with
  subheaders (levels, `ARCHIVE_OLPATH`); inherited tags; header without
  TODO keyword; existing `ARCHIVE_*` property; exported text of both files
  compared to what Emacs produces for the same input.
- Tests of the action: archive file loaded; not loaded but present;
  absent (created); load error (nothing moved).
- e2e with the WebDAV mock: long-press on refile, header gone from the
  file, present in `<file>.org_archive` with the properties; a short tap
  still opens the refile modal.
- `yarn test`, `yarn lint`, the e2e suite.
- TestFlight build from the branch through the `TestFlight` workflow, to
  try the long-press on an iPhone.

## Findings while implementing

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

Decisions:

- **Undo:** not offered. Undo syncs only the opened file, and the history
  from before the archive file was loaded lacks it. `archiveHeader`
  clears the undo history after archiving.
- **Where the thunk lives:** `archiveHeader` is in
  `src/actions/sync_backend.js`, not `src/actions/org.js`: it needs
  `pushBackup` and the loading of files from there, and `sync_backend.js`
  already imports `org.js`. `org.js` has the plain action creator
  `archiveSubtree`. `Header` binds the sync back-end actions.
- **Refreshing the archive file (changed after review):** archiving
  always works on the current remote archive file and needs a
  connection. A loaded or locally stored copy could be outdated, and
  archiving into it would overwrite the remote file. A clean copy is
  loaded again with `getFileContents` (with the `.organice-bak` backup
  like `fetchFile`), `parseFile`, `lastSyncAt` and clean; a dirty copy
  is pushed first, and refused when the remote file changed since its
  last sync. The opened file and the undo history are not touched.
  Archive actions into the same archive file run one after the other.
  When the header is gone after refreshing (e.g. the file was pulled
  meanwhile), nothing is archived.
- **"Not found":** a back-end rejects without an error only for a missing
  file. Dropbox and WebDAV did already; GitLab and Forgejo threw an error
  with the status, and now reject without one on 404. GitLab commits
  that GitLab refuses (e.g. creating a file that exists) used to pass
  silently and now fail. Any other error aborts the archiving. The
  archive file is created only after a "not found"; if creating fails,
  the header stays.
- **Sync (changed in the second review):** first, live sync skipped
  `ARCHIVE_SUBTREE` and `archiveHeader` pushed the archive file, then the
  source file. That order did not hold: live sync of a later edit, a
  queued debounced sync, and the syncs on startup, return, with the sync
  button and when online again push the dirty source file on their own;
  with a failed archive push and a pull of the archive file, the header
  was gone from both remote files. Now the archive file with the header
  is pushed before anything changes in the store (steps 6 to 8), and
  live sync handles `ARCHIVE_SUBTREE` like any edit. The worst case is a
  duplicate: the header is in the remote archive file and still in the
  remote source file when the source push fails or organice is closed
  first. Never a loss.
- **Changes during the archive push:** the move is dispatched on the
  state at the end of the push. If the header is still there and the
  archive file then equals what was pushed, it is clean. If not (the
  header, its parents or the archive file changed meanwhile), the
  archive file stays dirty, with the new `lastSyncAt`, and live sync
  pushes it again, so store and server agree afterwards. If the header
  is gone from the source (deleted, refiled, or the file reloaded), the
  store takes the pushed archive file, unless the archive file itself
  changed locally meanwhile (then it stays dirty), and the user is told
  that the header was archived as it was.
- **Serialization:** archivings into the same file run one after the
  other; one that throws does not stop those queued behind it.
- **Syncing dirty files that are not open (7240a110), kept:** after the
  change, archiving leaves only the source file dirty, like any edit, so
  syncing it on startup and return is no longer needed for the order,
  but it is harmless (each file is synced on its own, and an archive
  file is never left dirty by a failed archiving) and it shortens the
  time a header is in both remote files when the source push failed.
- **`doSync` while loading:** the deferred push now passes the path, so
  only the file that was loading is forced, not the opened one.
- **Long-press with a finger:** after a touch long-press, the browser
  emulated mousedown, mouseup and click; mousedown reset the long-press,
  so the click also ran the tap action, or selected the next header
  once the archived one was gone. `HeaderActionDrawer` now cancels the
  `touchend` of a long-press through a listener on the touched element
  itself (it still gets the event when the element was removed; React
  16 no longer does), ignores mouse events within 1s of a touch, and
  cancels the long-press when the finger moves more than 10px or
  anything scrolls. This applies to all long-press icons (plus, refile).
- **Tutorial:** the unauthenticated sample has no loading indicator, so
  a message would not be seen. The sample archives into an archive file
  that lives in memory only (static files are never synced or stored),
  so the long-press can be tried there. The e2e tests cover the sample
  and, with the WebDAV mock, a new and an existing archive file and the
  short tap.

Known limitations:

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

## Third review (after the rebase onto master)

The branch was rebased onto `origin/master` for the limits on local test
runs (#1163). A third review of the "push first, move afterwards" flow
found three more cases; all are fixed:

- **The archive file in the store is replaced during the push.** Undo
  goes back to the copy from before the refresh (file loads are not in
  the undo history), or a sync pulls the pushed version. Moving the
  header into that copy and marking it as just synced then pushed an
  outdated copy over the server (remote entries lost), or put the header
  into the archive file twice. `applyArchive` now gets the archive file
  the pushed contents were computed from and only moves the header when
  the store still has that same object. Otherwise the header stays in
  the source file, the archive file keeps its `lastSyncAt` (its next
  sync sees the pushed version as a remote change), and a message says
  that the header is in both files.
- **Undo and redo forced a push of every file with unsynced edits**
  (`sync({ forceAction: 'push' })` without a path). They now pass the
  opened file.
- **After a long-press with a finger, the next tap on an icon without a
  long-press action did nothing**, because the click that used to reset
  `isLongPressing` is now prevented. The flag is reset when the touch
  ends or is cancelled.

Not verified: the long-press in the WKWebView of the iOS app. Touch was
tested with Chromium touch emulation.
