import { Map } from 'immutable';
import { ActionCreators, ActionTypes, includeAction, newHistory } from 'redux-undo';

// Enhancers around the undoable org reducer.

// What `exportOrg` writes to the file.
const CONTENT_FIELDS = ['headers', 'linesBeforeHeadings'];

export const isUndoOrRedo = includeAction([ActionTypes.UNDO, ActionTypes.REDO]);

// Paths of the files that are in both org states and whose content
// differs between them.
export const filesWithChangedContent = (before, after) =>
  after
    .get('files')
    .keySeq()
    .filter((path) => before.hasIn(['files', path]))
    .filter((path) =>
      CONTENT_FIELDS.some(
        (field) => before.getIn(['files', path, field]) !== after.getIn(['files', path, field])
      )
    )
    .toArray();

const withSyncStateOf = (before, after) => {
  const changedPaths = filesWithChangedContent(before, after);
  return after.update('files', (files) =>
    files.map((file, path) => {
      if (!before.hasIn(['files', path])) {
        return file;
      }
      const fileBefore = before.getIn(['files', path]);
      return file
        .set('syncedContents', fileBefore.get('syncedContents'))
        .set('lastSyncAt', fileBefore.get('lastSyncAt'))
        .set('isDirty', changedPaths.includes(path) || fileBefore.get('isDirty'));
    })
  );
};

// `syncedContents` is a copy of the whole file, a new one with every
// push. Undo and redo keep the current one, so the other states of the
// history don't need theirs.
const withoutSyncedContents = (org) =>
  org.get('files', Map()).some((file) => file.has('syncedContents'))
    ? org.update('files', (files) => files.map((file) => file.delete('syncedContents')))
    : org;

const forgetSyncedContents = (history) => {
  const [past, future] = [history.past, history.future].map((states) => {
    const nextStates = states.map(withoutSyncedContents);
    return nextStates.some((org, index) => org !== states[index]) ? nextStates : states;
  });
  return past === history.past && future === history.future
    ? history
    : { ...history, past, future };
};

// Undo and redo restore the whole org state, including `isDirty`,
// `lastSyncAt` and `syncedContents` of every file. Those describe the
// server, which undo does not change: keep their current values, and mark
// the files whose content changed as dirty.
export const keepSyncState = (reducer) => (history, action) => {
  const nextHistory = reducer(history, action);
  if (nextHistory === history) {
    return nextHistory;
  }
  return forgetSyncedContents(
    isUndoOrRedo(action)
      ? newHistory(
          nextHistory.past,
          withSyncStateOf(history.present, nextHistory.present),
          nextHistory.future
        )
      : nextHistory
  );
};

// The history starts again with the state after one of `actionTypes`.
// redux-undo's `clearHistoryType` cannot do this: it keeps the state
// from before the action as the base of the next undo step.
export const resetHistoryOn = (actionTypes) => (reducer) => (history, action) => {
  const nextHistory = reducer(history, action);
  return actionTypes.includes(action.type)
    ? reducer(nextHistory, ActionCreators.clearHistory())
    : nextHistory;
};
