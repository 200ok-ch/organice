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

### 1. Time travel keeps the sync bookkeeping

A reducer enhancer around `undoable(orgReducer, ...)` in
`src/reducers/index.js` (in its own module, with unit tests). For the
redux-undo actions that replace `present` with another state (`UNDO`,
`REDO`, `JUMP`, `JUMP_TO_PAST`, `JUMP_TO_FUTURE`):

- For every file of the new `present`, `isDirty` and `lastSyncAt` are
  taken from the `present` before the action. They describe what the
  server has, and the server did not travel in time.
- Every file whose content differs between the two states is marked
  `isDirty`. "Content" is what `exportOrg` writes: `headers` and
  `linesBeforeHeadings`; check whether anything else reaches the export
  (`todoKeywordSets`, `fileConfigLines`) and include it. Immutable
  identity is enough for "differs"; a false positive only costs a push
  of unchanged content.

The enhancer is pure. It exports the function that lists the changed
files, for the middleware below.

A file that is in one state and not in the other cannot occur once
step 3 holds; the enhancer must still not throw then (keep the file of
the new `present` as it is).

### 2. Undo and redo are edits to the files they change

`src/middleware/live_sync.js` is where an edit is stored locally
(`saveEditedFileDebounced`) and, with live sync, synced. It handles the
time-travel actions the same way, for the files that the enhancer
reports as changed (state before `next(action)` against the state
after):

- `persistIsDirty(true, path)` for each, as `setDirty` does. Check how
  edits persist the dirty flag today (`saveEditedFileDebounced`) and use
  the same path, so that a file changed by undo is restored as unsynced
  after a restart.
- With live sync: `sync({ shouldSuppressMessages: true, path })` for
  each. No `forceAction`.

The overrides of `ActionCreators.undo` and `ActionCreators.redo` in
`src/reducers/index.js` and their comment are removed; `HeaderBar` and
`OrgFile` keep calling `ActionCreators.undo()` / `redo()`, which are
redux-undo's own again. Check every caller and the keyboard shortcuts.

### 3. No forced push except the user's own choice

- `doSync`, deferred while a sync of the file is running: `sync({ path })` instead of `sync({ forceAction: 'push' })`. With step 1 the reason
  for forcing is gone: `lastSyncAt` is no longer rewound, and the running
  push sets it when it finishes. The edits made meanwhile are already
  pushed by the `editedDuringPush` branch. Verify with a test that a
  quick series of edits and undos during a slow push ends with the last
  state on the server and without a conflict dialog.
- `forceAction: 'push'` stays for the "push" button of the conflict
  dialog (`OrgFile/index.js`), `'pull'` and `'manual'` as they are.

### 4. Loading a file resets the history

The history only spans states with the same loaded files in the same
versions. Declared in the configuration of `undoable`:

- `clearHistoryType: [ActionTypes.CLEAR_HISTORY, 'PARSE_FILE', ...]`
  with `neverSkipReducer: true`, so that the action is reduced and the
  history is reset to the resulting state. **Verify in redux-undo 1.1.0**
  (`node_modules/redux-undo/dist`) that this is what the two options do:
  the reducer runs for these actions, `past` and `future` are empty
  afterwards and `_latestUnfiltered` is the new `present`. Also check
  what `neverSkipReducer` changes for `UNDO`/`REDO` (the org reducer then
  sees these actions; it must return the state unchanged, including the
  wrapper in `src/reducers/org.js` that marks affected files dirty and
  recomputes logged time). If the options do not behave like this, use a
  small reducer enhancer that dispatches the same to the history; record
  the finding in this plan.
- Take stock of every action that adds, replaces or removes a file in
  `files` from outside the editor (`PARSE_FILE`, `ADD_NEW_FILE`, and
  whatever sign-out or file deletion use) and list them there. Creating
  a file counts: the set of loaded files must not change inside the
  history.
- Remove the explicit `clearHistory()` calls that this makes redundant
  (`fetchFile`), keep those that have another reason
  (`resetFileDisplay` leaves the file).

Consequence to state in the changelog: after a pull, or after another
file was loaded (for example a capture target or a file loaded on
startup that arrives late), the undo history starts again.

## Findings during implementation

Checked in the code and in redux-undo 1.1.0
(`node_modules/redux-undo/dist/redux-undo.mjs`) before implementing.

- **`clearHistoryType` with `neverSkipReducer` does not reset the
  history to the loaded state.** For an action in `clearHistoryType`,
  redux-undo first builds a new history from the _old_ `present`
  (`past`, `future` empty, `_latestUnfiltered` = old `present`) and only
  then, with `neverSkipReducer`, runs the reducer and spreads the result
  into `present`. `_latestUnfiltered` keeps the state from before the
  load. The next undoable edit pushes `_latestUnfiltered` into `past`, so
  one undo after "load, edit" brings back the state from _before the
  load_. Reproduced with a small reducer: after `LOAD` and one edit,
  `past` held the pre-load state and `undo` restored it.
  `ignoreInitialState: true` does not help: `_latestUnfiltered` is then
  `null`, and the first edit after every load (and after every
  `CLEAR_HISTORY`, e.g. opening a file) cannot be undone. `initTypes`
  returns the initial history of the store, not the loaded state.
- **`neverSkipReducer`** makes redux-undo also run the wrapped reducer on
  the new `present` for `UNDO`, `REDO`, the jumps and `CLEAR_HISTORY`
  (the history is spread, `_latestUnfiltered` stays the restored state).
  The org reducer returns the state unchanged for these actions (they are
  not `dirtying`, so the wrapper marks nothing and recomputes nothing).
  It is not needed with the decision below and is not set.
- **Decision for step 4:** a small reducer enhancer next to the
  configuration of `undoable` (`src/reducers/history.js`,
  `resetHistoryOn(actionTypes)`): it reduces the action through the
  undoable reducer as usual, and for the listed types then reduces
  redux-undo's own `CLEAR_HISTORY`, which makes the resulting state the
  only one (`past`, `future` empty, `_latestUnfiltered` = `present`).
  The list is declared once in `src/reducers/index.js`.
- **Actions that add, replace or remove a file in `files`:** only
  `PARSE_FILE` (download, pull, restoring an unsynced local copy) and
  `ADD_NEW_FILE` (creating a file). Sign out does not change `files` (it
  clears the storage; the app then starts over), and no action removes a
  file from `files`. `loadCachedFiles` fills the initial state before the
  store exists, so the history starts with these files.
- **How edits persist the dirty flag:** the live sync middleware calls
  `saveEditedFileDebounced`, which stores contents, `isDirty` and
  `lastSyncAt` of the state together (`saveFileFromState`). Files changed
  by time travel take the same path; a separate `persistIsDirty` would
  only write a subset of the same record.
- **Content:** `exportOrg` reads only `headers` and
  `linesBeforeHeadings`. `todoKeywordSets` and `fileConfigLines` are
  derived from `linesBeforeHeadings` when parsing and never exported;
  they are not compared.
- **Callers of undo/redo:** `HeaderBar` (buttons) and `OrgFile` (the
  undo keyboard shortcut) bind redux-undo's `ActionCreators`; once the
  overrides are gone they dispatch plain `UNDO`/`REDO` actions, which the
  middleware sees. `src/lib/native_app.test.js` dispatches
  `ActionCreators.undo()` as well.
- **Deferred sync in `doSync`:** it re-enqueues the same request with its
  own options (`path`, messages, `forceAction`) instead of only
  `{ path }`. A request that is deferred stays the request it was: a
  live sync stays quiet, and a push the user chose in the conflict dialog
  stays the user's choice. Nothing is forced that was not forced before
  deferring.

## Files to change

- `src/reducers/index.js`: configuration of `undoable`, enhancer wired
  in, overrides removed
- new `src/reducers/history.js` (time travel keeps the bookkeeping, loading resets the history) with unit tests
- `src/middleware/live_sync.js` and its tests
- `src/actions/org.js` (`doSync`), `src/actions/sync_backend.js`
  (`fetchFile`)
- tests: `src/actions/org.unit.test.js`, `e2e/tests/`
- `changelog.org` (`** Fixed` and `** Changed`), `README.org` where undo
  or sync conflicts are described

## Verification

Unit tests (real store with `thunk` and the live sync middleware, an
in-memory back-end that updates `lastModifiedAt` on every write, so that
conflict checks are realistic):

- Edit, sync, undo: the file is pushed without `forceAction`, no
  conflict dialog, `lastSyncAt` was not rewound.
- Edit, sync, the remote file changes elsewhere, undo: the conflict
  dialog opens; nothing is pushed.
- Refile a header to another loaded file, sync, undo: both files are
  dirty, stored locally and pushed; both remote files are as before the
  refile. Redo: both as after the refile.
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
- The enhancer alone: bookkeeping kept, changed files marked, unchanged
  files untouched, a file missing on one side does not throw.

e2e (WebDAV mock): edit, undo, the remote file has the old content
again; refile to another file and undo, both remote files restored.

Then `CI=true yarn test`, `yarn lint`, `npx prettier --check` on the
changed files, `yarn test:e2e` (see "Running tests" in `AGENTS.md`).

## Alternatives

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

## Results

- The store-level tests are in their own file,
  `src/actions/undo.unit.test.js`: they replace the IndexedDB file store
  with one in memory (`jest.mock`), which would also change the other
  tests in `src/actions/org.unit.test.js`. The middleware is tested
  there, through a real store; it has no tests of its own.
- The WebDAV mock of the e2e tests reported the current time as the
  modification time of every file on every request, so any edit more
  than 5 seconds after a sync looked like a conflict. It now keeps the
  time of the last write per file, like a real server.
- `README.org` says nothing about undo, and what it says about sync
  conflicts is still true; it is unchanged.

## Review: openness of headers after a load

- **Finding (reproduced by a test):** loading a file was several
  actions in the `parseFile` thunk: `SET_OPENNESS_STATE`, `PARSE_FILE`,
  `APPLY_OPENNESS_STATE`, then `SET_LAST_SYNC_AT` and `SET_DIRTY`. The
  history started at `PARSE_FILE`, with all headers closed, and
  `APPLY_OPENNESS_STATE` is not undoable. Undoing the first edit after a
  load (or a pull) brought back that state and collapsed the headers
  that were open. On master, `fetchFile` cleared the history after the
  openness was applied.
- **Fix:** loading is one action. `PARSE_FILE` applies the saved
  openness itself; the thunk no longer dispatches
  `APPLY_OPENNESS_STATE`, which had no other caller, so the action
  creator and its case in the reducer are removed. The reducer tests of
  the openness now test `PARSE_FILE`. The history is not reset at another
  action or a second time.
- `restoreUnsyncedLocalCopy` dispatches `PARSE_FILE` directly; it now
  also opens the headers that were open in that file (from the openness
  read at startup or by the last `parseFile`). That is right: restoring
  the local copy is loading the file, and the user expects the same view
  as after a download.
- The deferred sync of `doSync`, an undo of a refile where one of the
  two files has a conflict, and the history reset by a pull of a file
  other than the open one have tests of their own now.
