import { ActionCreators } from 'redux-undo';

import {
  setLoadingMessage,
  hideLoadingMessage,
  clearModalStack,
  setIsLoading,
  setDisappearingLoadingMessage,
} from './base';
import {
  addNewFile,
  archiveSubtree,
  fileErrorMessage,
  parseFile,
  releaseNativeCaptureForFile,
  reportFileError,
  restoreUnsyncedLocalCopy,
  setDirty,
  setLastSyncAt,
  sync,
} from './org';
import { localStorageAvailable, persistField } from '../util/settings_persister';
import {
  clearFileStore,
  getListingRecord,
  getOfflinePaths,
  putListingRecord,
} from '../util/file_store';
import { createGitlabOAuth } from '../sync_backend_clients/gitlab_sync_backend_client';
import { cancelAllNotifications } from '../lib/native_notifications';
import {
  archiveFilePreamble,
  archivePathFor,
  indexOfHeaderWithId,
  STATIC_FILE_PREFIX,
} from '../lib/org_utils';

import { addSeconds, isAfter, parseISO } from 'date-fns';
import { exportOrg } from '../lib/export_org';
import { saveSyncedFile } from '../util/file_persister';

import _ from 'lodash';

import pathParse from 'path-parse';

import { List, Map, Set } from 'immutable';

export const signOut = () => (dispatch, getState) => {
  switch (getState().syncBackend.get('client', {}).type) {
    case 'WebDAV':
      ['Endpoint', 'Username', 'Password'].forEach((e) => {
        persistField('webdav' + e, null);
      });
      break;
    case 'Dropbox':
      // `dropboxAccessToken` is a legacy token that was relevant
      // prior to switching to OAuth 2 and PKCE. Still deleting it
      // here for a consistent state in users localStorage.
      persistField('dropboxAccessToken', null);
      persistField('dropboxRefreshToken', null);
      persistField('codeVerifier', null);
      break;
    case 'GitLab':
      persistField('gitLabProject', null);
      createGitlabOAuth().reset();
      break;
    case 'Forgejo':
      ['Domain', 'Owner', 'Repository', 'AccessToken'].forEach((e) => {
        persistField('forgejo' + e, null);
      });
      break;
    default:
  }

  persistField('authenticatedSyncService', null);

  dispatch({ type: 'SIGN_OUT' });
  dispatch(clearModalStack());
  dispatch(hideLoadingMessage());

  if (localStorageAvailable) {
    localStorage.clear();
  }
  clearFileStore().catch((error) => console.warn('Could not delete local file copies', error));
  // They are about the files of the account that was signed out of.
  cancelAllNotifications();
};

// `offline` is set when showing a listing saved during an earlier visit
// instead of a fresh one: `Map({ savedAt, availablePaths })`. `savedAt` is
// `null` when no listing was saved. `availablePaths` are the files and
// folders that can be opened without the sync back-end.
export const setCurrentFileBrowserDirectoryListing = (
  directoryListing,
  hasMore,
  additionalSyncBackendState,
  path,
  offline = null
) => ({
  type: 'SET_CURRENT_FILE_BROWSER_DIRECTORY_LISTING',
  directoryListing,
  hasMore,
  additionalSyncBackendState,
  path,
  offline,
});

export const setIsLoadingMoreDirectoryListing = (isLoadingMore) => ({
  type: 'SET_IS_LOADING_MORE_DIRECTORY_LISTING',
  isLoadingMore,
});

const saveListing = (path, listing) =>
  putListingRecord({ path, listing: listing.toJS() }).catch((error) =>
    console.warn(`Could not save the listing of ${path}`, error)
  );

// Shows the listing of `path` saved during an earlier visit. Files can
// be opened when they have a local copy or are loaded, folders when
// their listing was saved.
const showSavedListing = (path) => async (dispatch, getState) => {
  let record;
  let offlinePaths = { files: [], folders: [] };
  try {
    [record, offlinePaths] = await Promise.all([getListingRecord(path), getOfflinePaths()]);
  } catch (error) {
    console.warn(`Could not read the saved listing of ${path}`, error);
  }
  const loadedPaths = getState().org.present.get('files').keySeq();
  const availablePaths = Set(offlinePaths.files).union(offlinePaths.folders).union(loadedPaths);
  dispatch(
    setCurrentFileBrowserDirectoryListing(
      record ? List(record.listing.map((entry) => Map(entry))) : null,
      false,
      null,
      path,
      Map({ savedAt: record ? record.savedAt : null, availablePaths })
    )
  );
};

export const getDirectoryListing = (path) => (dispatch, getState) => {
  if (getState().base.get('online') === false) {
    return dispatch(showSavedListing(path));
  }

  dispatch(setLoadingMessage('Getting listing...'));

  const client = getState().syncBackend.get('client');
  return client
    .getDirectoryListing(path)
    .then(({ listing, hasMore, additionalSyncBackendState }) => {
      dispatch(
        setCurrentFileBrowserDirectoryListing(listing, hasMore, additionalSyncBackendState, path)
      );
      dispatch(hideLoadingMessage());
      saveListing(path, listing);
    })
    .catch((error) => {
      dispatch(hideLoadingMessage());
      const error_summary = _.get(error, 'error.error_summary') || '';
      if ([400, 401].includes(error.status) || error_summary.includes('expired_access_token')) {
        dispatch(signOut());
      } else {
        console.error(error);
        return dispatch(showSavedListing(path));
      }
    });
};

export const loadMoreDirectoryListing = () => (dispatch, getState) => {
  dispatch(setIsLoadingMoreDirectoryListing(true));

  const client = getState().syncBackend.get('client');
  const path = getState().syncBackend.get('currentPath');
  const currentFileBrowserDirectoryListing = getState().syncBackend.get(
    'currentFileBrowserDirectoryListing'
  );
  return client
    .getMoreDirectoryListing(currentFileBrowserDirectoryListing.get('additionalSyncBackendState'))
    .then(({ listing, hasMore, additionalSyncBackendState }) => {
      const extendedListing = currentFileBrowserDirectoryListing.get('listing').concat(listing);
      dispatch(
        setCurrentFileBrowserDirectoryListing(
          extendedListing,
          hasMore,
          additionalSyncBackendState,
          path
        )
      );
      dispatch(setIsLoadingMoreDirectoryListing(false));
      saveListing(path, extendedListing);
    })
    .catch((error) => {
      console.error(error);
      dispatch(setIsLoadingMoreDirectoryListing(false));
    });
};

export const pushBackup = (pathOrFileId, contents) => {
  return (dispatch, getState) => {
    const client = getState().syncBackend.get('client');
    switch (client.type) {
      case 'Dropbox':
      case 'WebDAV':
        client
          .createFile(`${pathOrFileId}.organice-bak`, contents)
          .catch((error) => console.warn(`Could not back up ${pathOrFileId}`, error));
        break;
      case 'GitLab':
      case 'Forgejo':
        // No-op for git based backends, because the beauty of version control makes backup files redundant.
        break;
      default:
    }
  };
};

export const downloadFile = (path) => {
  return (dispatch, getState) => {
    dispatch(setLoadingMessage(`Downloading file ...`));
    restoreUnsyncedLocalCopy(path)(dispatch, getState).then((restored) => {
      // The file may have been loaded with unsynced edits, by this call
      // or by another one (e.g. `OrgFile` and `Entry` both download the
      // opened file if it is also loaded on startup).
      if (restored || hasUnsyncedEdits(getState(), path)) {
        dispatch(hideLoadingMessage());
        dispatch(sync({ path }));
      } else {
        dispatch(fetchFile(path));
      }
    });
  };
};

const hasUnsyncedEdits = (state, path) => !!state.org.present.getIn(['files', path, 'isDirty']);

const fetchFile = (path) => {
  return (dispatch, getState) => {
    getState()
      .syncBackend.get('client')
      .getFileContents(path)
      .then((fileContents) => {
        dispatch(hideLoadingMessage());
        if (hasUnsyncedEdits(getState(), path)) {
          // Unsynced edits were loaded while downloading: sync them
          // instead of replacing them with the remote version.
          dispatch(sync({ path }));
          return;
        }
        dispatch(pushBackup(path, fileContents));
        dispatch(parseFile(path, fileContents));
        dispatch(setLastSyncAt(addSeconds(new Date(), 5), path));
        dispatch(setDirty(false, path));
      })
      .catch((error) => {
        console.error(`Downloading ${path} failed`, error);
        dispatch(hideLoadingMessage());
        dispatch(setIsLoading(false, path));
        dispatch(reportFileError(path, 'load', error));
        dispatch(releaseNativeCaptureForFile(path));
      });
  };
};

/**
 * @param {String} path Returns the directory name of `path`.
 */
function dirName(path) {
  return pathParse(path).dir;
}

export const createFile = (path, content) => {
  return (dispatch, getState) => {
    dispatch(setLoadingMessage(`Creating file: ${path}`));
    getState()
      .syncBackend.get('client')
      .createFile(path, content)
      .then(() => {
        dispatch(setLastSyncAt(addSeconds(new Date(), 5), path));
        dispatch(hideLoadingMessage());
        dispatch(getDirectoryListing(dirName(path)));
      })
      .catch((error) => {
        console.error(`Creating ${path} failed`, error);
        dispatch(hideLoadingMessage());
        dispatch(setIsLoading(false, path));
        dispatch(reportFileError(path, 'create', error));
      });
  };
};

// The archiving into each archive file that is in progress, by path.
// Archiving into the same file runs one after the other.
const archivingInProgress = {};

const exportFile = (state, path) =>
  exportOrg({
    headers: state.org.present.getIn(['files', path, 'headers']),
    linesBeforeHeadings: state.org.present.getIn(['files', path, 'linesBeforeHeadings']),
    dontIndent: state.base.get('shouldNotIndentOnExport'),
  });

// Pushes the unsynced changes of the loaded file `path`, unless the
// remote file changed since the last sync: that needs a decision of the
// user, who has to open and sync it. Rejects with a message for the user.
const pushFile = (path) => (dispatch, getState) => {
  const client = getState().syncBackend.get('client');
  const syncFirst = `Open ${path} and sync it.`;
  return client.getFileContentsAndMetadata(path).then(
    ({ lastModifiedAt }) => {
      const lastSyncAt = getState().org.present.getIn(['files', path, 'lastSyncAt']);
      if (!lastSyncAt || !isAfter(lastSyncAt, parseISO(lastModifiedAt))) {
        return Promise.reject(
          `${path} has unsynced changes and was changed elsewhere. ${syncFirst}`
        );
      }
      const contents = exportFile(getState(), path);
      return client.updateFile(path, contents).then(
        () => {
          dispatch(setLastSyncAt(addSeconds(new Date(), 5), path));
          if (exportFile(getState(), path) === contents) {
            dispatch(setDirty(false, path));
          }
          saveSyncedFile(getState(), path);
        },
        (error) => Promise.reject(`Could not push ${path}: ${error}. ${syncFirst}`)
      );
    },
    (error) =>
      Promise.reject(
        error === undefined
          ? `${path} has unsynced changes and is gone from the server. ${syncFirst}`
          : fileErrorMessage('load', path, error)
      )
  );
};

// Brings the archive file `archivePath` of `sourcePath` up to date with
// the sync back-end without opening it, so that archiving never works on
// an outdated copy: unsynced changes are pushed first, else the remote
// file is loaded. The file is created on the back-end only when the
// back-end says that it does not exist (it rejects without an error),
// so an existing archive file is never overwritten. Rejects with a
// message for the user otherwise.
const refreshArchiveFile = (sourcePath, archivePath) => (dispatch, getState) => {
  const client = getState().syncBackend.get('client');
  const isLoaded = () => getState().org.present.hasIn(['files', archivePath, 'headers']);
  const isDirty = () => !!getState().org.present.getIn(['files', archivePath, 'isDirty']);

  const createArchiveFile = () => {
    const contents = archiveFilePreamble(sourcePath);
    return client.createFile(archivePath, contents).then(
      () => {
        dispatch(addNewFile(archivePath, contents));
        dispatch(setLastSyncAt(addSeconds(new Date(), 5), archivePath));
      },
      (error) => Promise.reject(fileErrorMessage('create', archivePath, error))
    );
  };

  const loadRemoteArchiveFile = () =>
    client.getFileContents(archivePath).then(
      (contents) => {
        if (isDirty()) {
          return Promise.reject(`${archivePath} was changed meanwhile. Try again.`);
        }
        dispatch(pushBackup(archivePath, contents));
        dispatch(parseFile(archivePath, contents));
        dispatch(setLastSyncAt(addSeconds(new Date(), 5), archivePath));
        dispatch(setDirty(false, archivePath));
      },
      (error) =>
        error === undefined
          ? createArchiveFile()
          : Promise.reject(fileErrorMessage('load', archivePath, error))
    );

  return restoreUnsyncedLocalCopy(archivePath)(dispatch, getState).then(() =>
    isLoaded() && isDirty() ? dispatch(pushFile(archivePath)) : loadRemoteArchiveFile()
  );
};

// Pushes the archive file, and the source file only once the archive
// file is on the server: the header must not leave the remote source
// file before it is in the remote archive file. A file that could not be
// pushed stays unsynced; it is pushed with the next sync (when organice
// becomes visible or online again, or with the sync button).
const pushArchivedFiles = (path, archivePath) => (dispatch) =>
  dispatch(pushFile(archivePath)).then(
    () =>
      dispatch(pushFile(path)).then(
        () => dispatch(setDisappearingLoadingMessage(`Archived to ${archivePath}`, 2000)),
        (message) =>
          dispatch(setDisappearingLoadingMessage(`Archived to ${archivePath}. ${message}`, 8000))
      ),
    (message) =>
      dispatch(
        setDisappearingLoadingMessage(
          `Archived here, but not yet on the server: ${message} ` +
            `Until then, ${path} keeps the header on the server.`,
          8000
        )
      )
  );

const archive = (path, headerId, archivePath) => (dispatch, getState) => {
  const headers = getState().org.present.getIn(['files', path, 'headers']);
  if (!headers || indexOfHeaderWithId(headers, headerId) === -1) {
    dispatch(
      setDisappearingLoadingMessage('Not archived: the header changed in the meantime.', 5000)
    );
    return false;
  }
  dispatch(archiveSubtree(path, headerId, archivePath, new Date()));
  // Undo syncs only the opened file, and the history before the
  // archive file was loaded doesn't have it. Undo is not offered.
  dispatch(ActionCreators.clearHistory());
  return true;
};

// Like Emacs `org-archive-subtree-default` with the default archive
// location: moves the subtree of `headerId` to the end of
// `<path>_archive`, then pushes both files. Only while online, and only
// into the current version of the archive file on the sync back-end;
// otherwise the header stays where it is. Resolves with whether it was
// archived.
//
// The archive file of a static file such as the sample only lives in
// memory, like the static file itself.
export const archiveHeader = (path, headerId) => (dispatch, getState) => {
  const archivePath = archivePathFor(path);

  if (path.startsWith(STATIC_FILE_PREFIX)) {
    if (!getState().org.present.hasIn(['files', archivePath, 'headers'])) {
      dispatch(addNewFile(archivePath, archiveFilePreamble(path)));
    }
    const archived = dispatch(archive(path, headerId, archivePath));
    if (archived) {
      dispatch(setDisappearingLoadingMessage('Archived', 2000));
    }
    return Promise.resolve(archived);
  }

  const run = () => {
    if (!getState().base.get('online')) {
      dispatch(setDisappearingLoadingMessage('Not archived. Archiving needs a connection.', 5000));
      return Promise.resolve(false);
    }
    dispatch(setLoadingMessage(`Archiving to ${archivePath} ...`));
    return dispatch(refreshArchiveFile(path, archivePath)).then(
      () => {
        if (!dispatch(archive(path, headerId, archivePath))) {
          return false;
        }
        return dispatch(pushArchivedFiles(path, archivePath)).then(() => true);
      },
      (message) => {
        console.error(`Archiving to ${archivePath} failed: ${message}`);
        dispatch(setDisappearingLoadingMessage(`Not archived. ${message}`, 5000));
        return false;
      }
    );
  };

  const previous = archivingInProgress[archivePath] || Promise.resolve();
  const archiving = previous.then(run);
  archivingInProgress[archivePath] = archiving;
  archiving.finally(() => {
    if (archivingInProgress[archivePath] === archiving) {
      delete archivingInProgress[archivePath];
    }
  });
  return archiving;
};
