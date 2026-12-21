# Undo across files

## Context

Undo and redo use redux-undo 1.1.0 on the whole `org` state
(`src/reducers/index.js`). That state holds, for every loaded file, the
content (`headers`, `linesBeforeHeadings`, ...), the sync bookkeeping
(`isDirty`, `lastSyncAt`) and the view state (selection, narrowing, the
opened path).

How it behaves today (read from the code on `master`, 9d8dd958):

1. **Undo rewinds the sync bookkeeping.** After an undo, `lastSyncAt` of
   a file is the one from the past, so the next sync sees the server
   version as newer: a false conflict. The comment above
   `ActionCreators.undo` says so, and works around it: undo and redo are
   overridden to mark the opened file dirty and to **force** a push.
2. **The forced push is not limited to one file.** `sync({ forceAction: 'push' })` has no path; `syncDebounced` then syncs every dirty file,
   and `doSync` skips the conflict check for all of them. An undo in one
   file can overwrite remote changes of another file that has unsynced
   edits. `doSync` has a second forced push of the same kind: when a sync
   of a file is still running, it defers with `sync({ forceAction: 'push' })`, again without a path. Its comment gives undo and redo as
   the reason.
3. **Undo syncs only the opened file.** `REFILE_SUBTREE` and
   `INSERT_CAPTURE` can change another file. Undoing them changes that
   file in the store, but it is not marked dirty, not stored locally and
   not pushed: store and server differ until the file is loaded again.
4. **Loading a file is not a history step.** `PARSE_FILE` is not in
   `UNDOABLE_ACTIONS`, so redux-undo keeps the state from before the load
   in `past` (`_latestUnfiltered`). `fetchFile` and `resetFileDisplay`
   clear the history by hand. The pull in `doSync`
   (`dispatch(parseFile(path, contents))`) and
   `restoreUnsyncedLocalCopy` do not. After a pull, undo brings back the
   content from before the pull and force-pushes it: the remote changes
   that were just pulled are overwritten.

This came up with archiving (pull request #1164): an archive action
changes two files, and with the behaviour above it could not be undone
safely, so it cleared the history instead. The user wants archiving to
be undoable through the normal history, without special cases. This
plan makes the history correct for actions that touch several files;
archiving then becomes an ordinary undoable action (plan
`2026-12-14-archive-subtree.md`, stacked on this one).

## Decisions

Agreed with the user:

1. Undo and redo do not rewind the sync bookkeeping.
2. Undo and redo are an edit to every file they change, synced like any
   other edit, with the normal conflict check. No forced push.
3. Loading a file resets the history, declared in one place.
4. Files changed by one undo are pushed in parallel, like the files of a
   refile to another file. No ordering rule.

Decided here (the user asked for a proposal):

5. **Undo follows the live sync setting, like any edit.** With live sync
   on, the changed files are synced right away, with the conflict check.
   With live sync off, they are marked as having unsynced changes and
   wait for the sync button, like after any other edit. Today undo
   pushes even with live sync off; that was part of the workaround.
6. **A real conflict shows the conflict dialog.** If the remote file
   changed since the last sync, undo no longer overwrites it; the user
   chooses between pull and push, as after any edit.

Out of scope:

- Edits that are not in `UNDOABLE_ACTIONS` (for example
  `DUPLICATE_HEADER`, `ADVANCE_CHECKBOX_STATE`,
  `UPDATE_TIMESTAMP_WITH_ID`). They stay as they are.
- redux-undo's `syncFilter`. Not needed for the decisions above; see
  "Alternatives".
- Moving `isDirty` and `lastSyncAt` out of the undoable state into their
  own slice. That is the most thorough form of decision 1, but it touches
  every reader of these fields; see "Alternatives".

## Approach

### 1. Undo and redo keep the sync bookkeeping

`keepSyncState` in `src/reducers/history.js`, a reducer enhancer around
`undoable(orgReducer, ...)`. For redux-undo's `UNDO` and `REDO` (organice
does not use its jumps):

- `isDirty` and `lastSyncAt` of every file are taken from the state
  before the action. They describe what the server has, and undo does not
  change the server.
- Every file whose content differs between the two states is marked
  `isDirty`. Content is what `exportOrg` reads: `headers` and
  `linesBeforeHeadings`. They are compared by identity; a false positive
  only costs a push of unchanged content.
- A file that is only in the new state stays as it is. Step 4 rules this
  case out; the enhancer must still not throw.

### 2. Undo and redo are edits to the files they change

`src/middleware/live_sync.js` handles an edit by storing the file locally
(`saveEditedFileDebounced`: content, `isDirty` and `lastSyncAt` together)
and, with live sync, syncing it. It does the same for the files whose
content an undo or redo changes, with
`sync({ shouldSuppressMessages: true, path })` for each and no
`forceAction`.

The overrides of `ActionCreators.undo` and `ActionCreators.redo` in
`src/reducers/index.js` are removed. `HeaderBar` and `OrgFile` keep
calling these action creators, which are redux-undo's own again.

### 3. No forced push except the user's own choice

When a sync of the file is still running, `doSync` queues the same
request again with its own options (`path`, messages, `forceAction`)
instead of `sync({ forceAction: 'push' })`. A live sync stays quiet, and
a push that the user chose in the conflict dialog stays forced. The
reason for forcing is gone: `lastSyncAt` is no longer rewound.

### 4. Loading or creating a file starts the history again

`resetHistoryOn(actionTypes)` in `src/reducers/history.js` reduces the
listed actions as usual and then redux-undo's own `CLEAR_HISTORY`, which
makes the resulting state the only one in the history. The list is
declared once in `src/reducers/index.js`. It holds the only two actions
that add or replace a file in `files`: `PARSE_FILE` (download, pull,
restoring an unsynced local copy) and `ADD_NEW_FILE`. No action removes a
file.

`fetchFile` no longer clears the history itself; `resetFileDisplay` still
does, because it leaves the file.

`PARSE_FILE` now applies the saved open headers itself, and the action
`APPLY_OPENNESS_STATE` is removed. As a separate action after the reset,
it was not part of the history, so undoing the first edit after a load
collapsed the headers that were open. `restoreUnsyncedLocalCopy` also
dispatches `PARSE_FILE` and now opens the same headers as a download.

## Files to change

- `src/reducers/index.js`: configuration of `undoable`, enhancer wired
  in, overrides removed
- new `src/reducers/history.js` (steps 1 and 4) with unit tests
- `src/middleware/live_sync.js`
- `src/actions/org.js` (`doSync`), `src/actions/sync_backend.js`
  (`fetchFile`), `src/reducers/org.js` (`PARSE_FILE`)
- tests: new `src/actions/undo.unit.test.js` and
  `e2e/tests/authenticated/undo-sync.spec.js`
- `sample.org`, `changelog.org`

## Documentation

- `sample.org`, section "Undo / Redo": undo and redo are synced like any
  other edit, organice asks when a file was changed elsewhere, and when
  the history starts again. No example: the buttons need signing in.
- `README.org` says nothing about undo, and what it says about sync
  conflicts stays true; it is unchanged.
- `changelog.org`: one entry in `** Changed`, one in `** Fixed`.

## Verification

Unit tests (real store with `thunk` and the live sync middleware, an
in-memory back-end that updates `lastModifiedAt` on every write, so that
conflict checks are realistic). They are in a file of their own, because
they replace the IndexedDB file store with one in memory:

- Edit, sync, undo: the file is pushed without `forceAction`, no
  conflict dialog, `lastSyncAt` was not rewound.
- Edit, sync, the remote file changes elsewhere, undo: the conflict
  dialog opens; nothing is pushed.
- Refile a header to another loaded file, sync, undo: both files are
  dirty, stored locally and pushed; both remote files are as before the
  refile. Redo: both as after the refile.
- The same undo when one of the two files changed elsewhere: organice
  asks for that file and pushes the other.
- Capture into another file, undo: the capture target is pushed without
  the captured header.
- Two files with unsynced edits; undo in one: the other is not pushed
  over a remote change (no forced push of unrelated files).
- Pull of the opened file, then undo: nothing to undo; the pulled
  content stays.
- A file is loaded while the history is not empty: the history is empty
  afterwards.
- Live sync off: undo marks the changed files dirty and pushes nothing;
  the sync button pushes them.
- A quick series of edits and undos during a slow push: last state on
  the server, no dialog.
- An edit during a slow push of one file does not push another file over
  its remote changes.
- Undoing the first edit after a load keeps the open headers open.
- The enhancer alone: bookkeeping kept, changed files marked, unchanged
  files untouched, a file missing on one side does not throw.

e2e (WebDAV mock): edit, undo, the remote file has the old content
again; refile to another file and undo, both remote files restored; undo
of a file that changed elsewhere asks, and after a pull there is nothing
to undo. The mock now keeps the time of the last write per file, like a
real server; before, it reported the current time on every request.

Then `CI=true yarn test`, `yarn lint`, `npx prettier --check` on the
changed files, `yarn test:e2e` (see "Running tests" in `AGENTS.md`).

## Alternatives

- **redux-undo's `clearHistoryType` with `neverSkipReducer`** instead of
  `resetHistoryOn`. Rejected: redux-undo 1.1.0 keeps the state from
  before the load in `_latestUnfiltered`, and the next edit puts it into
  the history. After "load, edit", one undo brings back the state from
  before the load.
- **Sync bookkeeping in its own slice, outside the undoable state.**
  Then nothing has to be carried over on time travel. Rejected for now:
  `files[path].isDirty` and `lastSyncAt` are read in many places
  (sync, persistence, the dirty indicator, tests), and the enhancer gives
  the same behaviour in one place.
- **`syncFilter: true`**, so that `past` holds the state right before
  each undoable action instead of the one after the previous undoable
  action. It would stop undo from also reverting edits that are not
  undoable themselves, but it changes what every undo restores
  (selection, opened headers). Not needed here, left for a change of its
  own together with the edits that are missing from
  `UNDOABLE_ACTIONS`.
- **Keeping the forced push and adding the other files to it.** Rejected:
  it would overwrite remote changes of more files.
- **A narrower history reset (possible follow-up, not implemented).**
  When the loaded file is identical in every entry of the history (no
  undoable step changed it), the loaded version could be put into all
  entries instead of resetting the history, so that loading a file
  that was not edited keeps the undo steps of the other files.

## Known limitations

- Files changed by one undo are pushed independently. If one push fails
  or runs into a conflict, the other still goes through; the failed one
  stays unsynced and is retried, as for a refile to another file.
- "Did the remote file change" is the comparison of the remote
  modification time with `lastSyncAt` that `doSync` already uses (set 5
  seconds ahead after a sync).
