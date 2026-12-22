/* global process */

import { isEmpty } from 'lodash';
import { orgFileExtensions } from '../lib/org_utils';

import { persistField, getPersistedField } from '../util/settings_persister';
import FileChangedError from './file_changed_error';

import { Dropbox } from 'dropbox';

import parseQueryString from '../util/parse_query_string';
import { dropboxRedirectUri } from '../lib/native_app';

import { fromJS, Map } from 'immutable';

/**
 * Gets a directory listing ready to be rendered by organice.
 *  - Filters files from `listing` down to org files.
 *  - Sorts folders atop of files.
 *  - Sorts both folders and files alphabetically.
 * @param {Array} listing
 */
export const filterAndSortDirectoryListing = (listing) => {
  const filteredListing = listing.filter((file) => {
    // Show all folders
    if (file['.tag'] === 'folder') return true;
    // Filter out all non-org files
    return file.name.match(orgFileExtensions);
  });
  return filteredListing.sort((a, b) => {
    // Folders before files
    if (a['.tag'] === 'folder' && b['.tag'] === 'file') {
      return -1;
    } else if (a['.tag'] === 'file' && b['.tag'] === 'folder') {
      return 1;
    } else {
      // Sorth both folders and files alphabetically
      return a.name > b.name ? 1 : -1;
    }
  });
};

// Dropbox SDK 10 passes the parsed error body as `error.error`; older
// versions passed it as a JSON string.
export const isNotFoundError = (error) => {
  if (typeof error === 'string') {
    return /missing required field 'path'/.test(error);
  }
  let body = error && error.error;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (e) {
      return false;
    }
  }
  const summary = body && body.error_summary;
  return typeof summary === 'string' && summary.startsWith('path/not_found');
};

// The answer to an upload whose `mode` does not allow to replace the file
// that is there. See `UploadError` in the types of the SDK.
const isConflictError = (error) => {
  const uploadError = error && error.status === 409 && error.error && error.error.error;
  return (
    !!uploadError &&
    uploadError['.tag'] === 'path' &&
    !!uploadError.reason &&
    uploadError.reason['.tag'] === 'conflict'
  );
};

function getCodeFromUrl() {
  return parseQueryString(window.location.search).code;
}

export default () => {
  let dbxPromise;

  const isSignedIn = () => new Promise((resolve) => resolve(true));

  const transformDirectoryListing = (listing) => {
    const sortedListing = filterAndSortDirectoryListing(listing);
    return fromJS(
      sortedListing.map((entry) => ({
        id: entry.id,
        name: entry.name,
        isDirectory: entry['.tag'] === 'folder',
        path: entry.path_display,
      }))
    );
  };

  const toDirectoryListing = (response) => ({
    listing: transformDirectoryListing(response.result.entries),
    hasMore: response.result.has_more,
    additionalSyncBackendState: Map({
      cursor: response.result.cursor,
    }),
  });

  const getDirectoryListing = (path) =>
    dbxPromise.then((dbx) => dbx.filesListFolder({ path })).then(toDirectoryListing);

  const getMoreDirectoryListing = (additionalSyncBackendState) => {
    const cursor = additionalSyncBackendState.get('cursor');
    return dbxPromise
      .then((dbx) => dbx.filesListFolderContinue({ cursor }))
      .then(toDirectoryListing);
  };

  // Without `autorename`, Dropbox refuses the upload when `mode` does not
  // allow it. With it, Dropbox would save a "conflicted copy" instead.
  // Dropbox accepts a text that the file has already, and writes a file
  // that was deleted meanwhile again.
  const uploadFile = (path, contents, mode) =>
    dbxPromise.then((dbx) => dbx.filesUpload({ path, contents, mode, autorename: false }));

  // Without `version`, whatever is there is overwritten.
  const updateFile = (path, contents, { version } = {}) =>
    uploadFile(
      path,
      contents,
      version ? { '.tag': 'update', update: version } : { '.tag': 'overwrite' }
    ).catch((error) => Promise.reject(isConflictError(error) ? new FileChangedError() : error));

  const createFile = (path, contents) =>
    uploadFile(path, contents, { '.tag': 'add' }).catch((error) =>
      Promise.reject(
        isConflictError(error) ? new FileChangedError('The file already exists.') : error
      )
    );

  const getFileContentsAndMetadata = (path) =>
    dbxPromise
      .then((dbx) => dbx.filesDownload({ path }))
      .then(
        (response) =>
          new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.addEventListener('error', () => reject(reader.error));
            reader.addEventListener('loadend', () =>
              resolve({
                contents: reader.result,
                lastModifiedAt: response.result.server_modified,
                version: response.result.rev,
              })
            );
            reader.readAsText(response.result.fileBlob);
          })
      )
      .catch((error) => {
        // A missing file rejects without an error; callers report that
        // as "not found". Every other error is passed on. (It used to be
        // swallowed, leaving the promise pending forever, see
        // https://github.com/200ok-ch/organice/issues/108.)
        return Promise.reject(isNotFoundError(error) ? undefined : error);
      });

  const getFileContents = (path) => {
    if (isEmpty(path)) return Promise.reject('No path given');
    return new Promise((resolve, reject) =>
      getFileContentsAndMetadata(path)
        .then(({ contents }) => resolve(contents))
        .catch(reject)
    );
  };

  const deleteFile = (path) =>
    new Promise((resolve, reject) =>
      dbxPromise.then((dbx) => {
        dbx
          .filesDelete({ path })
          .then(resolve)
          .catch((error) => reject(error.error.error['.tag'] === 'path_lookup', error));
      })
    );

  /* Dropbox documentation on OAuth2 and PKCE:

  -  SDK Repo: https://github.com/dropbox/dropbox-sdk-js
  -  OAuth Guide: https://developers.dropbox.com/oauth-guide
  -  PKCE: What and Why?: https://dropbox.tech/developers/pkce--what-and-why-
  -  Single HTML file example: https://github.com/dropbox/dropbox-sdk-js/blob/main/examples/javascript/pkce-browser/index.html
  -  SDK Docs: https://dropbox.github.io/dropbox-sdk-js/index.html
  -  Migrating App Permissions and Access Tokens: https://dropbox.tech/developers/migrating-app-permissions-and-access-tokens */

  const REDIRECT_URI = dropboxRedirectUri();

  dbxPromise = new Promise((resolve, reject) => {
    const dbx = new Dropbox({
      clientId: process.env.REACT_APP_DROPBOX_CLIENT_ID,
      fetch: fetch.bind(window),
    });
    const dbxAuth = dbx.auth;

    if (getCodeFromUrl()) {
      dbxAuth.setCodeVerifier(getPersistedField('codeVerifier'));
      dbxAuth
        .getAccessTokenFromCode(REDIRECT_URI, getCodeFromUrl())
        .then((response) => {
          dbxAuth.setRefreshToken(response.result.refresh_token);
          persistField('dropboxRefreshToken', response.result.refresh_token);

          resolve(dbx);
        })
        .catch((error) => {
          console.error(error);
        });
    } else {
      dbxAuth.setCodeVerifier(getPersistedField('codeVerifier'));
      dbxAuth.setRefreshToken(getPersistedField('dropboxRefreshToken'));
      resolve(dbx);
    }
  });

  return {
    type: 'Dropbox',
    isSignedIn,
    getDirectoryListing,
    getMoreDirectoryListing,
    updateFile,
    createFile,
    getFileContentsAndMetadata,
    getFileContents,
    deleteFile,
  };
};
