import { ActionCreators, ActionTypes, newHistory } from 'redux-undo';

// Enhancers around the undoable org reducer. The undo history holds the
// whole org state, so it also holds what organice knows about the
// server: `isDirty` and `lastSyncAt` of every file. The server does not
// travel in time with the user, so these are kept as they are.

const TIME_TRAVEL_ACTIONS = [
  ActionTypes.UNDO,
  ActionTypes.REDO,
  ActionTypes.JUMP,
  ActionTypes.JUMP_TO_PAST,
  ActionTypes.JUMP_TO_FUTURE,
];

// What `exportOrg` writes to the file.
const CONTENT_FIELDS = ['headers', 'linesBeforeHeadings'];

export const isTimeTravel = (action) => TIME_TRAVEL_ACTIONS.includes(action.type);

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

const keepSyncBookkeepingOfFiles = (before, after) => {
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

// Undo, redo and jumps take the sync bookkeeping of every file from the
// state before, and mark the files whose content they change as dirty.
export const keepSyncBookkeeping = (reducer) => (history, action) => {
  const nextHistory = reducer(history, action);
  if (!isTimeTravel(action) || nextHistory === history) {
    return nextHistory;
  }
  return newHistory(
    nextHistory.past,
    keepSyncBookkeepingOfFiles(history.present, nextHistory.present),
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
