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
import orgReducer from '../reducers/org';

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

const exportOrgFile = (orgState, path, dontIndent) =>
  exportOrg({
    headers: orgState.getIn(['files', path, 'headers']),
    linesBeforeHeadings: orgState.getIn(['files', path, 'linesBeforeHeadings']),
    dontIndent,
  });

const exportFile = (state, path) =>
  exportOrgFile(state.org.present, path, state.base.get('shouldNotIndentOnExport'));

const hasHeader = (state, path, headerId) => {
  const headers = state.org.present.getIn(['files', path, 'headers']);
  return !!headers && indexOfHeaderWithId(headers, headerId) !== -1;
};

// Writes `contents` to `path` on the sync back-end, unless the remote file
// changed since the last sync of the loaded file: that needs a decision
// of the user. Changes nothing in the store. Rejects with a message for
// the user.
const pushContents = (path, contents) => (dispatch, getState) => {
  const client = getState().syncBackend.get('client');
  return client.getFileContentsAndMetadata(path).then(
    ({ lastModifiedAt }) => {
      const lastSyncAt = getState().org.present.getIn(['files', path, 'lastSyncAt']);
      if (!lastSyncAt || !isAfter(lastSyncAt, parseISO(lastModifiedAt))) {
        return Promise.reject(`${path} was changed elsewhere.`);
      }
      return client
        .updateFile(path, contents)
        .catch((error) => Promise.reject(`Could not save ${path}: ${error}.`));
    },
    (error) =>
      Promise.reject(
        error === undefined
          ? `${path} is gone from the server.`
          : fileErrorMessage('load', path, error)
      )
  );
};

// Pushes the unsynced changes of the loaded file `path`. Rejects with a
// message for the user, who has to open and sync the file to decide.
const pushFile = (path) => (dispatch, getState) => {
  const contents = exportFile(getState(), path);
  return dispatch(pushContents(path, contents)).then(
    () => {
      dispatch(setLastSyncAt(addSeconds(new Date(), 5), path));
      if (exportFile(getState(), path) === contents) {
        dispatch(setDirty(false, path));
      }
      saveSyncedFile(getState(), path);
    },
    (message) =>
      Promise.reject(
        `Unsynced changes of ${path} could not be pushed: ${message} Open ${path} and sync it.`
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

// Moves the header into the archive file in the store once the archive
// file with the header is on the server. The store then has what was
// pushed; a change of the header during the push stays unsynced and is
// pushed by the next sync, so store and server never differ unnoticed.
//
// `archiveFileBefore` is the archive file in the store that the pushed
// contents were computed from. Other syncs of the archive file wait for
// the archive action, but the store can still have other contents of it
// by now: it was edited, a sync the user started pulled it, or undo went
// back to a version from before its unsynced changes were pushed.
// Moving the header into it would not give what was pushed: the header
// stays in the source file. The server has a version that the store
// doesn't, so `lastSyncAt` is set to before the push (with the same 5
// seconds of tolerance for the clocks as `doSync`): the next sync of the
// archive file sees the pushed version as a change on the server and
// pulls it, or asks the user when the archive file has unsynced changes,
// instead of overwriting it. Only the contents count: undo of another
// edit restores the same contents with the current sync bookkeeping.
const applyArchive = (action, pushedContents, archiveFileBefore, pushStartedAt) => (
  dispatch,
  getState
) => {
  const { sourcePath, sourceHeaderId, targetPath: archivePath } = action;
  const state = getState();
  const archiveFile = state.org.present.getIn(['files', archivePath]);
  const hasContentsOfBefore = ['headers', 'linesBeforeHeadings'].every(
    (field) => archiveFile && archiveFile.get(field) === archiveFileBefore.get(field)
  );

  if (!hasContentsOfBefore) {
    dispatch(setLastSyncAt(addSeconds(pushStartedAt, -5), archivePath));
    saveSyncedFile(getState(), archivePath);
    dispatch(
      setDisappearingLoadingMessage(
        `Archived to ${archivePath} on the server, but ${archivePath} changed here meanwhile: the header is also still in ${sourcePath}.`,
        8000
      )
    );
    return;
  }

  // The server has the pushed version now.
  dispatch(setLastSyncAt(addSeconds(new Date(), 5), archivePath));

  if (hasHeader(state, sourcePath, sourceHeaderId)) {
    // Live sync pushes the source file like after any edit.
    dispatch(action);
    // Unless the header changed during the push, the store has exactly
    // what was pushed.
    if (exportFile(getState(), archivePath) === pushedContents) {
      dispatch(setDirty(false, archivePath));
    }
    saveSyncedFile(getState(), archivePath);
    dispatch(setDisappearingLoadingMessage(`Archived to ${archivePath}`, 2000));
    return;
  }

  // The header left the source file during the push (deleted, refiled,
  // or the file was reloaded). The server has it archived as it was.
  dispatch(parseFile(archivePath, pushedContents));
  dispatch(setDirty(false, archivePath));
  saveSyncedFile(getState(), archivePath);
  dispatch(
    setDisappearingLoadingMessage(
      `Archived to ${archivePath} as it was: the header changed in ${sourcePath} meanwhile.`,
      8000
    )
  );
};

// Like Emacs `org-archive-subtree-default` with the default archive
// location: moves the subtree of `headerId` to the end of
// `<path>_archive`. Only while online, and only into the current version
// of the archive file on the sync back-end. The archive file with the
// header is pushed first, and only then is the header moved in organice;
// the source file is then synced like after any edit. So the header is
// never missing from both remote files: at worst, it is in both until the
// source file is pushed. Otherwise the header stays where it is. Resolves
// with whether it was archived.
//
// The archive file of a static file such as the sample only lives in
// memory, like the static file itself.
export const archiveHeader = (path, headerId) => (dispatch, getState) => {
  const archivePath = archivePathFor(path);
  const notArchived = (message) => {
    dispatch(setDisappearingLoadingMessage(`Not archived. ${message}`, 5000));
    return false;
  };
  const headerGone = 'The header changed in the meantime.';

  if (path.startsWith(STATIC_FILE_PREFIX)) {
    if (!hasHeader(getState(), path, headerId)) {
      return Promise.resolve(notArchived(headerGone));
    }
    if (!getState().org.present.hasIn(['files', archivePath, 'headers'])) {
      dispatch(addNewFile(archivePath, archiveFilePreamble(path)));
    }
    dispatch(archiveSubtree(path, headerId, archivePath, new Date()));
    dispatch(setDisappearingLoadingMessage('Archived', 2000));
    return Promise.resolve(true);
  }

  const pushArchive = () => {
    const state = getState();
    if (!hasHeader(state, path, headerId)) {
      return Promise.reject(headerGone);
    }
    // The archive file after the move, computed without changing the store
    const action = archiveSubtree(path, headerId, archivePath, new Date());
    const pushedContents = exportOrgFile(
      orgReducer(state.org.present, action),
      archivePath,
      state.base.get('shouldNotIndentOnExport')
    );
    const archiveFileBefore = state.org.present.getIn(['files', archivePath]);
    const pushStartedAt = new Date();
    return dispatch(pushContents(archivePath, pushedContents)).then(() =>
      dispatch(applyArchive(action, pushedContents, archiveFileBefore, pushStartedAt))
    );
  };

  // An archive action is a sync of the archive file: it starts once no
  // other sync of the archive file runs, and marks the archive file as
  // loading until it ends, so that `doSync` defers other syncs of it
  // meanwhile, as it does while one of its own syncs runs.
  const startSyncOfArchiveFile = () =>
    new Promise((resolve) => {
      const startWhenIdle = () => {
        if (getState().base.get('isLoading').includes(archivePath)) {
          setTimeout(startWhenIdle, 250);
          return;
        }
        dispatch(setIsLoading(true, archivePath));
        resolve();
      };
      startWhenIdle();
    });

  const run = () => {
    if (!getState().base.get('online')) {
      return notArchived('Archiving needs a connection.');
    }
    dispatch(setLoadingMessage(`Archiving to ${archivePath} ...`));
    return startSyncOfArchiveFile().then(() =>
      Promise.resolve()
        .then(() => dispatch(refreshArchiveFile(path, archivePath)))
        .then(pushArchive)
        .then(
          () => true,
          (message) => {
            console.error(`Archiving to ${archivePath} failed: ${message}`);
            return notArchived(message);
          }
        )
        .finally(() => dispatch(setIsLoading(false, archivePath)))
    );
  };

  // A failed archiving must not stop those queued behind it.
  const previous = (archivingInProgress[archivePath] || Promise.resolve()).catch(() => {});
  const archiving = previous.then(run).catch((error) => {
    console.error(`Archiving to ${archivePath} failed`, error);
    return notArchived(String(error));
  });
  archivingInProgress[archivePath] = archiving;
  archiving.finally(() => {
    if (archivingInProgress[archivePath] === archiving) {
      delete archivingInProgress[archivePath];
    }
  });
  return archiving;
};
