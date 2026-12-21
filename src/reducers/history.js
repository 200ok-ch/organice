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
        .set('lastSyncAt', fileBefore.get('lastSyncAt'))
        .set('isDirty', changedPaths.includes(path) || fileBefore.get('isDirty'));
    })
  );
};

// Undo and redo restore the whole org state, including `isDirty` and
// `lastSyncAt` of every file. Those describe the server, which undo does
// not change: keep their current values, and mark the files whose
// content changed as dirty.
export const keepSyncState = (reducer) => (history, action) => {
  const nextHistory = reducer(history, action);
  if (!isUndoOrRedo(action) || nextHistory === history) {
    return nextHistory;
  }
  return newHistory(
    nextHistory.past,
    withSyncStateOf(history.present, nextHistory.present),
    nextHistory.future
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
