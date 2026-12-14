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
3. If `archivePath` is loaded (`files` has it), dispatch
   `ARCHIVE_SUBTREE`.
4. Otherwise load it first, without changing the opened file: an unsynced
   local copy, then the sync back-end. When the back-end says the file
   does not exist, add it as a new file and create it on the back-end
   (all four clients have `createFile`).
5. If the archive file can be neither loaded nor created (offline, or an
   error other than "not found"), show an error and leave the header where
   it is. A "not found" must be told apart from other errors for each
   back-end; when in doubt, do not archive. Never overwrite an existing
   archive file with a new one.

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
