import { sync } from '../actions/org';
import { setDisappearingLoadingMessage } from '../actions/base';
import { saveEditedFileDebounced } from '../util/file_persister';
import { determineAffectedFiles } from '../reducers/org';
import { filesWithChangedContent, isTimeTravel } from '../reducers/history';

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

// Stores the files that an action edits locally and, with live sync,
// syncs them. Undo, redo and jumps edit the files whose content they
// change.
export default (store) => (next) => (action) => {
  const stateBefore = store.getState().org.present;
  const result = next(action);
  const stateAfter = store.getState().org.present;

  const editedFiles = isTimeTravel(action)
    ? filesWithChangedContent(stateBefore, stateAfter)
    : determineAffectedFiles(stateBefore, action);

  // Save and sync after the dispatch that is running now has returned.
  setTimeout(() => {
    const onFailure = (path) => warnAboutFailedLocalSave(store, path);
    editedFiles.forEach((path) => saveEditedFileDebounced(store.getState, path, onFailure));

    // Archiving pushes the archive file before the source file itself.
    if (store.getState().base.get('shouldLiveSync') && action.type !== 'ARCHIVE_SUBTREE') {
      editedFiles.forEach((path) => store.dispatch(sync({ shouldSuppressMessages: true, path })));
    }
  }, 0);

  return result;
};
