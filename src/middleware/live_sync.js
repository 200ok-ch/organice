import { sync } from '../actions/org';
import { setDisappearingLoadingMessage } from '../actions/base';
import { saveEditedFileDebounced } from '../util/file_persister';
import { determineAffectedFiles } from '../reducers/org';
import { filesWithChangedContent, isUndoOrRedo } from '../reducers/history';

// Paths for which the user has already been warned in this session,
// so that every further edit doesn't repeat the warning.
const pathsWarnedAboutLocalSave = new Set();

const warnAboutFailedLocalSave = (store, path) => {
  if (pathsWarnedAboutLocalSave.has(path)) return;
  pathsWarnedAboutLocalSave.add(path);
  store.dispatch(
    setDisappearingLoadingMessage(
      `Could not store changes to ${path} locally. Sync before closing organice.`,
      5000
    )
  );
};

// Saves a local copy of every file that an action edits and, with live
// sync, syncs it. Undo and redo count as edits to the files whose
// content they change.
export default (store) => (next) => (action) => {
  const stateBefore = store.getState().org.present;
  const result = next(action);
  const stateAfter = store.getState().org.present;

  const editedFiles = isUndoOrRedo(action)
    ? filesWithChangedContent(stateBefore, stateAfter)
    : determineAffectedFiles(stateBefore, action);

  // Wait until the caller is done: it may dispatch more edits, and the
  // first save and sync run without a delay.
  setTimeout(() => {
    const onFailure = (path) => warnAboutFailedLocalSave(store, path);
    editedFiles.forEach((path) => saveEditedFileDebounced(store.getState, path, onFailure));

    if (store.getState().base.get('shouldLiveSync')) {
      editedFiles.forEach((path) => store.dispatch(sync({ shouldSuppressMessages: true, path })));
    }
  }, 0);

  return result;
};
