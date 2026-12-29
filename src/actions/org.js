import { ActionCreators, ActionTypes } from 'redux-undo';
import { Map } from 'immutable';
import { debounce } from 'lodash';
import {
  setLoadingMessage,
  hideLoadingMessage,
  setIsLoading,
  setDisappearingLoadingMessage,
  activatePopup,
  closePopup,
} from './base';
import { exportOrg } from '../lib/export_org';
import substituteTemplateVariables from '../lib/capture_template_substitution';
import { headerWithPath, STATIC_FILE_PREFIX } from '../lib/org_utils';
import { contentsOnServer, hasUnknownChanges, isSameOnServer } from '../lib/synced_contents';

import sampleCaptureTemplates from '../lib/sample_capture_templates';

import { parseISO } from 'date-fns';
import { persistIsDirty, saveFileContents, saveSyncedFile } from '../util/file_persister';
import { getFileRecord } from '../util/file_store';
import { localStorageAvailable, readOpennessState } from '../util/settings_persister';
import { removeNativeCapture } from '../lib/native_captures';
import FileChangedError from '../sync_backend_clients/file_changed_error';

// The text of the loaded file `path`, as it is pushed.
export const exportFile = (state, path) =>
  exportOrg({
    headers: state.org.present.getIn(['files', path, 'headers']),
    linesBeforeHeadings: state.org.present.getIn(['files', path, 'linesBeforeHeadings']),
    dontIndent: state.base.get('shouldNotIndentOnExport'),
  });

export const parseFile = (path, contents) => (dispatch, getState) => {
  // Asynchronous, never throws: a failed write of the local copy must
  // not fail the sync.
  saveFileContents(getState(), path, contents);
  if (localStorageAvailable && !path.startsWith(STATIC_FILE_PREFIX)) {
    const opennessState = readOpennessState();
    if (!!opennessState) {
      dispatch(setOpennessState(path, opennessState[path]));
    }
  }
  dispatch({
    type: 'PARSE_FILE',
    path,
    contents,
  });
};

// What organice knows about the file `path` on the server: its text after
// the last sync, when that was, and the texts pushed since without an
// answer.
export const setSyncState = (path, { syncedContents, lastSyncAt, unconfirmedPushes = [] }) => ({
  type: 'SET_SYNC_STATE',
  path,
  syncedContents,
  lastSyncAt,
  unconfirmedPushes,
});

// The server has `contents` as the text of `path`, and the file in the
// store has it, too, or was edited since.
export const markSynced = (path, contents) =>
  setSyncState(path, {
    syncedContents: contentsOnServer(contents),
    lastSyncAt: new Date(),
  });

// `contents` of `path` is about to be pushed. If no answer arrives, the
// server can have it nevertheless. `markSynced` ends that. Save the file
// right after this: iOS can end organice during the push.
export const addUnconfirmedPush = (path, contents) => ({
  type: 'ADD_UNCONFIRMED_PUSH',
  path,
  contents: contentsOnServer(contents),
});

// Replaces the version `serverContents` on the server, which the user was
// asked about, with the file in the store. If the file changed on the
// server again since, the user is asked again.
export const overwriteServerVersion = (path, serverContents) => (dispatch, getState) => {
  dispatch(
    setSyncState(path, {
      syncedContents: contentsOnServer(serverContents),
      lastSyncAt: getState().org.present.getIn(['files', path, 'lastSyncAt']),
    })
  );
  dispatch(sync({ path }));
};

export const resetFileDisplay = () => {
  return (dispatch) => {
    dispatch(widenHeader());
    dispatch(closePopup());
    dispatch({ type: 'CLEAR_SEARCH' });
    dispatch(setPath(null));
    dispatch(ActionCreators.clearHistory());
  };
};

const getDebouncedSyncFunction = () =>
  debounce((dispatch, options) => dispatch(doSync(options)), 3000, {
    leading: true,
    trailing: true,
  });
const debouncedSyncFunctions = {};
const syncDebounced = (dispatch, getState, options) => {
  // to make sure no file is skipped when multiple files are dirty
  // a seperately debounced function is used per file
  let filesToSync = [];
  if (options.path) {
    filesToSync = [options.path];
  } else {
    // if no path is passed in, sync all dirty files
    const files = getState().org.present.get('files');
    filesToSync = files.keySeq().filter((path) => files.getIn([path, 'isDirty']));
  }
  filesToSync.forEach((path) => {
    let debouncedSyncFunction = debouncedSyncFunctions[path];
    if (!debouncedSyncFunction) {
      debouncedSyncFunctions[path] = getDebouncedSyncFunction();
      debouncedSyncFunction = debouncedSyncFunctions[path];
    }
    debouncedSyncFunction(dispatch, { ...options, path });
  });
};

export const sync = (options) => (dispatch, getState) => {
  // Don't do anything if the browser is not online. When it gets back
  // from an offline state, a new `sync`action will be triggered then.
  if (getState().base.get('online')) {
    // If the user hits the 'sync' button, sync all files at once, even
    // if the sync 'should' be debounced. A file that is already being
    // synced is synced again afterwards, see `doSync`.
    if (options.forceAction === 'manual') {
      const files = getState().org.present.get('files');
      files.keySeq().forEach((path) => dispatch(doSync({ ...options, forceAction: null, path })));
    } else {
      syncDebounced(dispatch, getState, options);
    }
  }
};

// doSync is the actual sync action synchronizing/persisting the Org
// file. When 'live sync' is enabled, there's potentially a quick
// succession of calls to 'sync' and therefore to the sync back-end
// happening. These calls need to be debounced. If there's a really
// succession of calls, only the first and last synchronization will
// happen.
// Note: This action is a redux-thunk action (because it returns a
// function). This function is defined every time it is called. Hence,
// wrapping it in `debounce` will not be good enough. Since it would
// be a new function every time, it would be called every time. The
// solution is to define an inner function `sync` outside of the
// wrapping function `syncDebounced`. This will actually debounce
// `doSync`, because the inner function `sync` will be created only
// once.
const doSync = ({
  forceAction = null,
  successMessage = 'Changes pushed',
  shouldSuppressMessages = false,
  // Whether the sync back-end refused the push of the sync before.
  isAfterRefusal = false,
  path,
} = {}) => (dispatch, getState) => {
  const client = getState().syncBackend.get('client');
  const currentPath = getState().org.present.get('path');
  path = path || currentPath;
  if (!path || path.startsWith(STATIC_FILE_PREFIX)) {
    return;
  }

  // Calls do `doSync` are already debounced using a timer, but on big
  // Org files or slow connections, it's still possible to have
  // concurrent requests to `doSync` which has no merit. When
  // `isLoading`, don't trigger another sync in parallel. Instead,
  // call `syncDebounced` and return immediately. This will
  // recursively enqueue the request to do a sync until the current
  // sync is finished. Since it's a debounced call, enqueueing it
  // recursively is efficient.
  // This has no exceptions, also not for the 'sync' button: of two
  // pushes of a file that are in progress at the same time, the older
  // one can arrive last and overwrite the newer one, with the file
  // counting as synced. So whoever writes a loaded file to the sync
  // back-end (`doSync` and `archiveHeader`) only starts when the file is
  // not loading, marks it as loading, and is the only one to end that,
  // once the back-end has answered.
  if (getState().base.get('isLoading').includes(path)) {
    // Keep the options: a pull that the user asked for must stay one.
    dispatch(sync({ forceAction, successMessage, shouldSuppressMessages, isAfterRefusal, path }));
    return;
  }

  if (!shouldSuppressMessages) {
    dispatch(setLoadingMessage(`Syncing ...`));
  }
  dispatch(setIsLoading(true, path));
  dispatch(clearOrgFileErrorMessage(path));

  restoreUnsyncedLocalCopy(path)(dispatch, getState)
    .then(() => client.getFileContentsAndMetadata(path))
    .then((serverVersion) => {
      const { contents: serverContents, lastModifiedAt } = serverVersion;
      const file = getState().org.present.getIn(['files', path], Map());
      const isDirty = file.get('isDirty');

      const finish = (message) => {
        if (!shouldSuppressMessages) {
          dispatch(setDisappearingLoadingMessage(message, 2000));
        } else {
          setTimeout(() => dispatch(hideLoadingMessage()), 2000);
        }
        dispatch(setIsLoading(false, path));
      };

      if (!isDirty && contentsOnServer(serverContents) === file.get('syncedContents')) {
        finish('Nothing to sync');
        return;
      }

      // The server has the text of the file, but organice did not know that,
      // e.g. from a local copy without `syncedContents`. Pulling it would
      // replace all headers, also the one that the user is editing.
      if (
        !isDirty &&
        file.has('headers') &&
        isSameOnServer(exportFile(getState(), path), serverContents)
      ) {
        finish('Nothing to sync');
        dispatch(markSynced(path, serverContents));
        saveSyncedFile(getState(), path);
        return;
      }

      if (!isDirty || forceAction === 'pull') {
        dispatch(parseFile(path, serverContents));
        dispatch(setDirty(false, path));
        dispatch(markSynced(path, serverContents));
        finish(`Latest version pulled: ${path}`);
        return;
      }

      const contents = exportFile(getState(), path);

      // E.g. an earlier push arrived although it seemed to fail.
      if (isSameOnServer(contents, serverContents)) {
        finish(successMessage);
        dispatch(markSynced(path, contents));
        dispatch(setDirty(false, path));
        saveSyncedFile(getState(), path);
        return;
      }

      if (hasUnknownChanges(file, serverVersion)) {
        dispatch(hideLoadingMessage());
        dispatch(setIsLoading(false, path));
        dispatch(
          activatePopup('sync-confirmation', {
            lastServerModifiedAt: parseISO(lastModifiedAt),
            lastSyncAt: file.get('lastSyncAt'),
            path,
            serverContents,
          })
        );
        return;
      }

      dispatch(addUnconfirmedPush(path, contents));
      saveSyncedFile(getState(), path);
      client
        .updateFile(path, contents, { version: serverVersion.version })
        .then(() => {
          finish(successMessage);
          dispatch(markSynced(path, contents));
          // Edits made while the push was in progress are not on the
          // server yet: keep the file unsynced and push them next.
          const editedDuringPush = exportFile(getState(), path) !== contents;
          if (editedDuringPush) {
            saveSyncedFile(getState(), path);
            dispatch(sync({ path }));
          } else {
            dispatch(setDirty(false, path));
            saveSyncedFile(getState(), path);
          }
        })
        .catch((error) => {
          const isRefusal = error instanceof FileChangedError;
          if (isRefusal && !isAfterRefusal) {
            // The file changed on the server since the download above. The
            // next sync sees what it is now, and asks the user if needed.
            dispatch(hideLoadingMessage());
            dispatch(setIsLoading(false, path));
            dispatch(sync({ successMessage, shouldSuppressMessages, isAfterRefusal: true, path }));
            return;
          }
          const err = `There was an error pushing the file ${path}: ${error.toString()}`;
          console.error(err);
          dispatch(setDisappearingLoadingMessage(err, 5000));
          dispatch(hideLoadingMessage());
          dispatch(setIsLoading(false, path));
          // Re-enqueue the file to be synchronized again
          dispatch(sync({ isAfterRefusal: isRefusal, path }));
        });
    })
    .catch((error) => {
      console.error(`Syncing ${path} failed`, error);
      dispatch(hideLoadingMessage());
      dispatch(setIsLoading(false, path));
      dispatch(reportFileError(path, 'load', error));
    });
};

export const openHeader = (headerId) => ({
  type: 'OPEN_HEADER',
  headerId,
});

export const toggleHeaderOpened = (headerId, closeSubheadersRecursively) => ({
  type: 'TOGGLE_HEADER_OPENED',
  headerId,
  closeSubheadersRecursively,
});

export const selectHeader = (headerId) => (dispatch) => {
  dispatch({ type: 'SELECT_HEADER', headerId });

  if (!!headerId) {
    dispatch(setSelectedTableCellId(null));
    dispatch(setSelectedListItemId(null));
  }
};

export const selectHeaderIndex = (headerIndex) => (dispatch) => {
  dispatch({ type: 'SELECT_HEADER_INDEX', headerIndex });
};

export const setPath = (path) => (dispatch) => {
  dispatch({
    type: 'SET_PATH',
    path,
  });
  dispatch({ type: ActionTypes.CLEAR_HISTORY });
};

export const selectHeaderAndOpenParents = (path, headerId) => (dispatch) => {
  dispatch(setPath(path));
  dispatch({ type: 'OPEN_PARENTS_OF_HEADER', headerId });
  // select header after the file is displayed to allow the header to scroll into view
  setTimeout(() => dispatch(selectHeader(headerId)), 0);
};

// Header IDs change on every parse, so a header that is referenced from
// outside of organice (e.g. a notification) is looked up by its title.
// Opens only the file when the header is gone.
export const selectHeaderWithRawTitle = (path, rawTitle) => (dispatch, getState) => {
  const header = getState()
    .org.present.getIn(['files', path, 'headers'])
    ?.find((header) => header.getIn(['titleLine', 'rawTitle']) === rawTitle);
  if (header) {
    dispatch(selectHeaderAndOpenParents(path, header.get('id')));
  } else {
    dispatch(setPath(path));
  }
};

/**
 * Action to advance the state, e.g. TODO -> DONE, of the header specified in headerId.
 *
 * @param {*} headerId headerId to advance, or null if you want the currently narrowed header.
 * @param {*} logIntoDrawer false to log state change into body, true to log into :LOGBOOK: drawer.
 */
export const advanceTodoState = (headerId, logIntoDrawer) => ({
  type: 'ADVANCE_TODO_STATE',
  headerId,
  logIntoDrawer,
  dirtying: true,
  timestamp: new Date(),
});

export const setTodoState = (headerId, newTodoState, logIntoDrawer) => ({
  type: 'SET_TODO_STATE',
  newTodoState,
  headerId,
  logIntoDrawer,
  dirtying: true,
  timestamp: new Date(),
});

export const enterEditMode = (editModeType) => ({
  type: 'ENTER_EDIT_MODE',
  editModeType,
});

export const exitEditMode = () => ({
  type: 'EXIT_EDIT_MODE',
});

export const updateHeaderTitle = (headerId, newRawTitle) => ({
  type: 'UPDATE_HEADER_TITLE',
  headerId,
  newRawTitle,
  dirtying: true,
});

export const updateHeaderDescription = (headerId, newRawDescription) => ({
  type: 'UPDATE_HEADER_DESCRIPTION',
  headerId,
  newRawDescription,
  dirtying: true,
});

export const addHeader = (headerId) => ({
  type: 'ADD_HEADER',
  headerId,
  // Performance optimization: Don't actually sync a whole Org file
  // for an empty header. When the user adds some data and triggers
  // UPDATE_HEADER_TITLE, then it makes sense to save it.
  dirtying: false,
});

export const duplicateHeader = (headerId) => ({
  type: 'DUPLICATE_HEADER',
  headerId,
  dirtying: true,
});

export const createFirstHeader = () => ({
  type: 'CREATE_FIRST_HEADER',
  dirtying: true,
});

export const selectNextSiblingHeader = (headerId) => ({
  type: 'SELECT_NEXT_SIBLING_HEADER',
  headerId,
});

export const addHeaderAndEdit = (headerId) => (dispatch) => {
  dispatch(addHeader(headerId));
  dispatch(selectNextSiblingHeader(headerId));
  dispatch(activatePopup('title-editor'));
};

export const selectNextVisibleHeader = (headerId) => ({
  type: 'SELECT_NEXT_VISIBLE_HEADER',
  headerId,
});

export const selectPreviousVisibleHeader = (headerId) => ({
  type: 'SELECT_PREVIOUS_VISIBLE_HEADER',
  headerId,
});

export const removeHeader = (headerId) => ({
  type: 'REMOVE_HEADER',
  headerId,
  dirtying: true,
});

export const moveHeaderUp = (headerId) => ({
  type: 'MOVE_HEADER_UP',
  headerId,
  dirtying: true,
});

export const moveHeaderDown = (headerId) => ({
  type: 'MOVE_HEADER_DOWN',
  headerId,
  dirtying: true,
});

export const moveHeaderToPosition = (sourceHeaderId, targetHeaderId, position) => ({
  type: 'MOVE_HEADER_TO_POSITION',
  sourceHeaderId,
  targetHeaderId,
  position,
  dirtying: true,
});

export const moveHeaderLeft = (headerId) => ({
  type: 'MOVE_HEADER_LEFT',
  headerId,
  dirtying: true,
});

export const moveHeaderRight = (headerId) => ({
  type: 'MOVE_HEADER_RIGHT',
  headerId,
  dirtying: true,
});

export const moveSubtreeLeft = (headerId) => ({
  type: 'MOVE_SUBTREE_LEFT',
  headerId,
  dirtying: true,
});

export const moveSubtreeRight = (headerId) => ({
  type: 'MOVE_SUBTREE_RIGHT',
  headerId,
  dirtying: true,
});

export const refileSubtree = (sourcePath, sourceHeaderId, targetPath, targetHeaderId) => ({
  type: 'REFILE_SUBTREE',
  sourcePath,
  sourceHeaderId,
  targetPath,
  targetHeaderId,
  dirtying: true,
});

// Moves a subtree to the end of the loaded file `targetPath`. See
// `archiveHeader` in `sync_backend.js`, which loads or creates that file.
export const archiveSubtree = (sourcePath, sourceHeaderId, targetPath, archiveTime) => ({
  type: 'ARCHIVE_SUBTREE',
  sourcePath,
  sourceHeaderId,
  targetPath,
  archiveTime,
  dirtying: true,
});

export const addNote = (inputText, currentDate) => ({
  type: 'HEADER_ADD_NOTE',
  inputText,
  currentDate,
  dirtying: true,
});

export const narrowHeader = (headerId) => ({
  type: 'NARROW_HEADER',
  headerId,
});

export const widenHeader = () => ({
  type: 'WIDEN_HEADER',
});

export const setOpennessState = (path, opennessState) => ({
  type: 'SET_OPENNESS_STATE',
  path,
  opennessState,
});

// Normally, local copies are loaded before the app starts. If that
// failed or timed out, a file whose local copy has unsynced edits is not
// loaded. Load that copy before the file is synced or downloaded, so the
// edits are pushed (or the user is asked) instead of replaced by the
// remote version. Resolves with whether a copy was loaded; never rejects.
export const restoreUnsyncedLocalCopy = (path) => (dispatch, getState) => {
  const isLoaded = () => getState().org.present.hasIn(['files', path, 'headers']);
  if (!path || path.startsWith(STATIC_FILE_PREFIX) || isLoaded()) {
    return Promise.resolve(false);
  }
  return getFileRecord(path)
    .then((record) => {
      if (!record || !record.isDirty || isLoaded()) {
        return false;
      }
      dispatch({ type: 'PARSE_FILE', path, contents: record.contents });
      dispatch(dirtyAction(true, path));
      dispatch(
        setSyncState(path, {
          syncedContents: record.syncedContents,
          lastSyncAt: record.lastSyncAt ? parseISO(record.lastSyncAt) : undefined,
          unconfirmedPushes: record.unconfirmedPushes,
        })
      );
      return true;
    })
    .catch(() => false);
};

export const dirtyAction = (isDirty, path) => ({
  type: 'SET_DIRTY',
  isDirty,
  path,
});

export const setDirty = (isDirty, path) => (dispatch, getState) => {
  persistIsDirty(isDirty, path || getState().org.present.get('path'));
  dispatch(dirtyAction(isDirty, path));
};

export const setSelectedDescriptionItemIndex = (itemIndex) => (dispatch) => {
  dispatch({ type: 'SET_SELECTED_DESCRIPTION_ITEM_INDEX', itemIndex });
};

export const setSelectedTableId = (tableId) => (dispatch) => {
  dispatch({ type: 'SET_SELECTED_TABLE_ID', tableId });
};

export const setSelectedTableCellId = (cellId) => (dispatch) => {
  dispatch({ type: 'SET_SELECTED_TABLE_CELL_ID', cellId });

  if (!!cellId) {
    dispatch(setSelectedListItemId(null));
  }
};

export const addNewTableRow = () => ({
  type: 'ADD_NEW_TABLE_ROW',
  dirtying: true,
});

export const removeTableRow = () => ({
  type: 'REMOVE_TABLE_ROW',
  dirtying: true,
});

export const addNewTableColumn = () => ({
  type: 'ADD_NEW_TABLE_COLUMN',
  dirtying: true,
});

export const removeTableColumn = () => ({
  type: 'REMOVE_TABLE_COLUMN',
  dirtying: true,
});

export const moveTableRowDown = () => ({
  type: 'MOVE_TABLE_ROW_DOWN',
  dirtying: true,
});

export const moveTableRowUp = () => ({
  type: 'MOVE_TABLE_ROW_UP',
  dirtying: true,
});

export const moveTableColumnLeft = () => ({
  type: 'MOVE_TABLE_COLUMN_LEFT',
  dirtying: true,
});

export const moveTableColumnRight = () => ({
  type: 'MOVE_TABLE_COLUMN_RIGHT',
  dirtying: true,
});

export const updateTableCellValue = (cellId, newValue) => ({
  type: 'UPDATE_TABLE_CELL_VALUE',
  cellId,
  newValue,
  dirtying: true,
});

export const insertCapture = (templateId, content, shouldPrepend) => (dispatch, getState) => {
  dispatch(closePopup());

  const template = getState()
    .capture.get('captureTemplates')
    .concat(sampleCaptureTemplates)
    .find((template) => template.get('id') === templateId);
  dispatch({ type: 'INSERT_CAPTURE', template, content, shouldPrepend, dirtying: true });
};

export const insertCaptureFromHeader = (templateId, header, shouldPrepend) => (
  dispatch,
  getState
) => {
  dispatch(closePopup());

  const template = getState()
    .capture.get('captureTemplates')
    .concat(sampleCaptureTemplates)
    .find((template) => template.get('id') === templateId);
  const targetPath = template.get('file') || getState().org.present.get('path');
  dispatch({ type: 'INSERT_CAPTURE_FROM_HEADER', template, header, shouldPrepend, dirtying: true });
  dispatch(sync({ successMessage: 'Item captured', path: targetPath }));
};

export const clearPendingCapture = () => ({
  type: 'CLEAR_PENDING_CAPTURE',
});

export const setPendingCapture = (pendingCapture) => ({
  type: 'SET_PENDING_CAPTURE',
  pendingCapture,
});

const isTemplateAvailableIn = (template, path) =>
  template.get('isAvailableInAllOrgFiles') || template.get('orgFilesWhereAvailable').includes(path);

// A capture from the iOS app that fails stays stored on the phone and
// is tried again, so the message names the todo and what to fix.
export const nativeCaptureFailure = (content, reason) =>
  `Could not capture "${content}": ${reason} organice tries again the next time it is opened.`;

// Captures from Siri and the Shortcuts app in the iOS app name a
// template but no file. They go through the same pending capture as
// URL captures, which opens the target file and inserts once it is
// loaded. Returns the failure message, or null once the capture is pending.
export const captureFromNative = ({ id, content, template: templateName }) => (
  dispatch,
  getState
) => {
  const state = getState();
  if (!state.syncBackend.get('isAuthenticated')) {
    return nativeCaptureFailure(content, 'sign in first.');
  }

  const template = state.capture
    .get('captureTemplates')
    .find((template) => template.get('description').trim() === templateName.trim());
  if (!template) {
    return nativeCaptureFailure(
      content,
      `there is no capture template named "${templateName}". Create it.`
    );
  }

  // The sample and the changelog cannot be captured into.
  const openPath = state.org.present.get('path');
  const capturePath =
    template.get('file') ||
    (openPath && !openPath.startsWith(STATIC_FILE_PREFIX) ? openPath : null);
  if (!capturePath) {
    return nativeCaptureFailure(
      content,
      `the "${templateName}" capture template has no target file. Set one in the template.`
    );
  }
  if (!isTemplateAvailableIn(template, capturePath)) {
    return nativeCaptureFailure(
      content,
      `the "${templateName}" capture template is not available in ${capturePath}. Make it available there.`
    );
  }

  dispatch(
    setPendingCapture(
      Map({
        capturePath,
        captureTemplateName: templateName,
        captureContent: content,
        customCaptureVariables: Map(),
        nativeCaptureId: id,
      })
    )
  );
  return null;
};

// A capture from the iOS app whose target file cannot be downloaded
// would keep redirecting to that file. It stays stored on the phone.
export const releaseNativeCaptureForFile = (path) => (dispatch, getState) => {
  const pendingCapture = getState().org.present.get('pendingCapture');
  if (!pendingCapture || !pendingCapture.get('nativeCaptureId')) return;
  if (pendingCapture.get('capturePath') !== path) return;

  const templateName = pendingCapture.get('captureTemplateName');
  dispatch(clearPendingCapture());
  dispatch(
    setDisappearingLoadingMessage(
      nativeCaptureFailure(
        pendingCapture.get('captureContent'),
        `${path} could not be loaded. Check the connection and the target file of the "${templateName}" template.`
      ),
      8000
    )
  );
};

export const insertPendingCapture = () => (dispatch, getState) => {
  const path = getState().org.present.get('path');
  const pendingCapture = getState().org.present.get('pendingCapture');
  const templateName = pendingCapture.get('captureTemplateName');
  const captureContent = pendingCapture.get('captureContent');
  const customCaptureVariables = pendingCapture.get('customCaptureVariables');
  const nativeCaptureId = pendingCapture.get('nativeCaptureId');
  const failureMessage = (message, nativeReason) =>
    nativeCaptureId ? nativeCaptureFailure(captureContent, nativeReason) : message;

  dispatch(clearPendingCapture());
  window.history.pushState({}, '', window.location.pathname);

  const template = getState()
    .capture.get('captureTemplates')
    .filter((template) => isTemplateAvailableIn(template, path))
    .find((template) => template.get('description').trim() === templateName.trim());
  if (!template) {
    dispatch(
      setDisappearingLoadingMessage(
        failureMessage(
          `Capture failed: "${templateName}" template not found or not available in this file`,
          `the "${templateName}" capture template is missing or not available in ${path}.`
        ),
        8000
      )
    );
    return;
  }

  const targetPath = template.get('file') || path;

  const headerPaths = template.get('headerPaths');
  const targetHeaders = getState().org.present.getIn(['files', targetPath, 'headers']);
  const targetHeader = targetHeaders && headerWithPath(targetHeaders, headerPaths);
  if (headerPaths.size > 0 && !targetHeader) {
    dispatch(
      setDisappearingLoadingMessage(
        failureMessage(
          `Capture failed: "${template.get('description')}" header path invalid in ${targetPath}`,
          `the header path of the "${templateName}" capture template does not exist in ${targetPath}. Fix the template.`
        ),
        8000
      )
    );
    return;
  }

  const [substitutedTemplate, initialCursorIndex] = substituteTemplateVariables(
    template.get('template'),
    customCaptureVariables
  );

  const content = !!initialCursorIndex
    ? `${substitutedTemplate.substring(
        0,
        initialCursorIndex
      )}${captureContent}${substitutedTemplate.substring(initialCursorIndex)}`
    : `${substitutedTemplate}${captureContent}`;

  dispatch(insertCapture(template.get('id'), content, template.get('shouldPrepend')));
  if (nativeCaptureId) removeNativeCapture(nativeCaptureId);
  dispatch(sync({ successMessage: 'Item captured', path: targetPath }));
};

export const advanceCheckboxState = (listItemId) => ({
  type: 'ADVANCE_CHECKBOX_STATE',
  listItemId,
  dirtying: true,
});

export const setSelectedListItemId = (listItemId) => (dispatch) => {
  dispatch({ type: 'SET_SELECTED_LIST_ITEM_ID', listItemId });

  if (!!listItemId) {
    dispatch(selectHeader(null));
    dispatch(setSelectedTableCellId(null));
  }
};

export const updateListTitleValue = (listItemId, newValue) => ({
  type: 'UPDATE_LIST_TITLE_VALUE',
  listItemId,
  newValue,
  dirtying: true,
});

export const updateListContentsValue = (listItemId, newValue) => ({
  type: 'UPDATE_LIST_CONTENTS_VALUE',
  listItemId,
  newValue,
  dirtying: true,
});

export const addNewListItem = () => ({
  type: 'ADD_NEW_LIST_ITEM',
  dirtying: true,
});

export const selectNextSiblingListItem = () => ({
  type: 'SELECT_NEXT_SIBLING_LIST_ITEM',
});

export const addNewListItemAndEdit = () => (dispatch) => {
  dispatch(addNewListItem());
  dispatch(selectNextSiblingListItem());
  dispatch(enterEditMode('list-title'));
};

export const removeListItem = () => ({
  type: 'REMOVE_LIST_ITEM',
  dirtying: true,
});

export const moveListItemUp = () => ({
  type: 'MOVE_LIST_ITEM_UP',
  dirtying: true,
});

export const moveListItemDown = () => ({
  type: 'MOVE_LIST_ITEM_DOWN',
  dirtying: true,
});

export const moveListItemLeft = () => ({
  type: 'MOVE_LIST_ITEM_LEFT',
  dirtying: true,
});

export const moveListItemRight = () => ({
  type: 'MOVE_LIST_ITEM_RIGHT',
  dirtying: true,
});

export const moveListSubtreeLeft = () => ({
  type: 'MOVE_LIST_SUBTREE_LEFT',
  dirtying: true,
});

export const moveListSubtreeRight = () => ({
  type: 'MOVE_LIST_SUBTREE_RIGHT',
  dirtying: true,
});

export const setHeaderTags = (headerId, tags) => ({
  type: 'SET_HEADER_TAGS',
  headerId,
  tags,
  dirtying: true,
});

export const reorderTags = (fromIndex, toIndex) => ({
  type: 'REORDER_TAGS',
  fromIndex,
  toIndex,
  dirtying: true,
});

export const reorderPropertyList = (fromIndex, toIndex) => (dispatch, getState) =>
  dispatch({
    type: 'REORDER_PROPERTY_LIST',
    fromIndex,
    toIndex,
    headerId: getState().base.getIn(['activePopup', 'data', 'headerId']),
    dirtying: true,
  });

/**
 * Action to change the timestamp using a cross-cutting id.
 *
 * @param {*} timestampId cross-cutting id of the timestamp (might be in the title or description).
 * @param {*} newTimestamp the new value for the timestamp;
 *                         must have the form: {id:, type:, firstTimestamp:, secondTimestamp:}.
 */
export const updateTimestampWithId = (timestampId, newTimestamp) => ({
  type: 'UPDATE_TIMESTAMP_WITH_ID',
  timestampId,
  newTimestamp,
  dirtying: true,
});

export const updatePlanningItemTimestamp = (headerId, planningItemIndex, newTimestamp) => ({
  type: 'UPDATE_PLANNING_ITEM_TIMESTAMP',
  headerId,
  planningItemIndex,
  newTimestamp,
  dirtying: true,
});

export const addNewPlanningItem = (headerId, planningType) => ({
  type: 'ADD_NEW_PLANNING_ITEM',
  headerId,
  planningType,
  dirtying: true,
  timestamp: new Date(),
});

export const removePlanningItem = (headerId, planningItemIndex) => ({
  type: 'REMOVE_PLANNING_ITEM',
  headerId,
  planningItemIndex,
  dirtying: true,
});

export const removeTimestamp = (headerId, timestampId) => ({
  type: 'REMOVE_TIMESTAMP',
  headerId,
  timestampId,
  dirtying: true,
});

export const updatePropertyListItems = (headerId, newPropertyListItems) => ({
  type: 'UPDATE_PROPERTY_LIST_ITEMS',
  headerId,
  newPropertyListItems,
  dirtying: true,
});

// Sync back-ends reject without an error when a file does not exist.
// Every other failure carries an error, including exceptions thrown
// while handling a successful download. Show those instead of
// claiming that the file is missing.
export const fileErrorMessage = (verb, path, error) => {
  if (!error) {
    return `File ${path} not found`;
  }
  const description = error.name && error.message ? `${error.name}: ${error.message}` : error;
  return `Could not ${verb} ${path}: ${description}`;
};

// Takes over the screen only when nothing of `path` is loaded and it is
// the file being viewed. A loaded file stays usable (e.g. while offline),
// and failures of files synced in the background show a message instead.
export const reportFileError = (path, verb, error) => (dispatch, getState) => {
  const org = getState().org.present;
  if (org.hasIn(['files', path, 'headers'])) {
    const loadedVerb = verb === 'load' ? 'sync' : verb;
    dispatch(setDisappearingLoadingMessage(fileErrorMessage(loadedVerb, path, error), 5000));
  } else if (path === org.get('path')) {
    dispatch(setOrgFileErrorMessage(fileErrorMessage(verb, path, error), path));
  } else {
    dispatch(setDisappearingLoadingMessage(fileErrorMessage(verb, path, error), 5000));
  }
};

// Clears the error of `path`, leaving errors of other files alone.
export const clearOrgFileErrorMessage = (path) => (dispatch, getState) => {
  const errorPath = getState().org.present.get('orgFileErrorPath');
  if (!errorPath || errorPath === path) {
    dispatch(setOrgFileErrorMessage(null));
  }
};

export const setOrgFileErrorMessage = (message, path = null) => ({
  type: 'SET_ORG_FILE_ERROR_MESSAGE',
  message,
  path,
});

export const setLogEntryStop = (headerId, entryId, time) => ({
  type: 'SET_LOG_ENTRY_STOP',
  headerId,
  entryId,
  time,
  dirtying: true,
});

export const createLogEntryStart = (headerId, time) => ({
  type: 'CREATE_LOG_ENTRY_START',
  headerId,
  time,
  dirtying: true,
});

export const updateLogEntryTime = (headerId, entryIndex, entryType, newTime) => ({
  type: 'UPDATE_LOG_ENTRY_TIME',
  headerId,
  entryIndex,
  entryType,
  newTime,
  dirtying: true,
});

export const setSearchFilterInformation = (searchFilter, cursorPosition, context) => ({
  type: 'SET_SEARCH_FILTER_INFORMATION',
  searchFilter,
  cursorPosition,
  context,
});

export const setShowClockDisplay = (showClockDisplay) => ({
  type: 'TOGGLE_CLOCK_DISPLAY',
  showClockDisplay,
});

export const updateFileSettingFieldPathValue = (settingId, fieldPath, newValue) => ({
  type: 'UPDATE_FILE_SETTING_FIELD_PATH_VALUE',
  settingId,
  fieldPath,
  newValue,
});

export const reorderFileSetting = (fromIndex, toIndex) => ({
  type: 'REORDER_FILE_SETTING',
  fromIndex,
  toIndex,
});

export const deleteFileSetting = (settingId) => ({
  type: 'DELETE_FILE_SETTING',
  settingId,
});

export const addNewEmptyFileSetting = () => (dispatch) =>
  dispatch({ type: 'ADD_NEW_EMPTY_FILE_SETTING' });

export const restoreFileSettings = (newSettings) => ({
  type: 'RESTORE_FILE_SETTINGS',
  newSettings,
});

export const saveBookmark = (context, bookmark) => ({
  type: 'SAVE_BOOKMARK',
  context,
  bookmark,
});

export const deleteBookmark = (context, bookmark) => ({
  type: 'DELETE_BOOKMARK',
  context,
  bookmark,
});

export const addNewFile = (path, content) => ({
  type: 'ADD_NEW_FILE',
  path,
  content,
});
