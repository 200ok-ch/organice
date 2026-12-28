import { fromJS } from 'immutable';
// Parcel does not resolve the browser export from the package root.
import { createClient } from 'webdav/dist/web/index.js';
import { isEmpty } from 'lodash';
import { attachmentPathWithSuffix, blobToArrayBuffer } from './attachment_file_utils';

/**
 * Gets a directory listing ready to be rendered by organice.
 *  - Filters files from `listing` down to org files.
 *  - Sorts folders atop of files.
 *  - Sorts both folders and files alphabetically.
 * @param {Array} listing
 */
export const filterAndSortDirectoryListing = (listing) => {
  return listing
    .filter((file) => {
      // Show all folders
      if (file.type === 'directory') return true;
      // And only file with the 'org' extension
      return file.basename.match(/org$|org_archive$/);
    })
    .sort((a, b) => {
      // Folders before files
      if (a.type === 'directory' && b.type !== 'directory') {
        return -1;
      } else {
        return a.basename > b.basename ? 1 : -1;
      }
    });
};

const SIGNED_OUT_STATUSES = [401, 403, 404];

export default (url, login, password) => {
  const webdavClient = createClient(url, { username: login, password: password });
  const isSignedIn = () =>
    new Promise((resolve) => {
      // There's no direct API to know if the login worked. So, let's
      // check if the root folder contents can be accessed.
      getDirectoryListing('/')
        .then(() => {
          resolve(true);
        })
        .catch((error) => {
          // Only a server rejecting the login or the URL means signed out.
          // Signing out deletes the local copies, so a server that can't be
          // reached (e.g. while offline) must not.
          const status = error.status || (error.response && error.response.status);
          if (SIGNED_OUT_STATUSES.includes(status)) {
            console.error("Login didn't work, error: ", JSON.stringify(error));
            resolve(false);
          } else {
            console.warn('Could not reach the WebDAV server', error);
            resolve(true);
          }
        });
    });

  const transformDirectoryListing = (listing) => {
    const sortedListing = filterAndSortDirectoryListing(listing);
    return fromJS(
      sortedListing.map((entry) => ({
        id: entry.filename,
        name: entry.basename,
        isDirectory: entry.type === 'directory',
        path: entry.filename,
      }))
    );
  };

  const getDirectoryListing = (path) =>
    new Promise((resolve, reject) => {
      webdavClient
        .getDirectoryContents(path)
        .then((response) =>
          resolve({
            listing: transformDirectoryListing(response),
          })
        )
        .catch(reject);
    });

  const getMoreDirectoryListing = (_additionalSyncBackendState) => {
    // TODO
    return new Promise((resolve, reject) => resolve());
  };

  const uploadFile = (path, contents) =>
    new Promise((resolve, reject) =>
      webdavClient
        .putFileContents(path, contents, { overwrite: true })
        .then(resolve())
        .catch(reject)
    );

  const updateFile = uploadFile;
  const createFile = uploadFile;

  const createAttachmentFile = async (path, contents) => {
    const bytes = await blobToArrayBuffer(contents);
    for (let suffix = 1; suffix <= 100; suffix += 1) {
      const candidate = suffix === 1 ? path : attachmentPathWithSuffix(path, suffix);
      const created = await webdavClient.putFileContents(candidate, bytes, {
        overwrite: false,
      });
      if (created) {
        return candidate;
      }
    }

    throw new Error(`Could not find an available filename for ${path}`);
  };

  // A missing file rejects without an error; callers report that as "not
  // found". Other errors (e.g. no network) are passed on.
  const fileReadError = (error) => {
    if (error && error.response && error.response.status === 404) return undefined;
    // Fetch reports network failures with a browser-specific TypeError.
    if (
      error instanceof TypeError &&
      /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?)$/.test(
        error.message
      )
    ) {
      return new Error('Network Error');
    }
    return error;
  };

  const getFileContentsAndMetadata = (path) =>
    new Promise((resolve, reject) =>
      webdavClient
        .stat(path)
        .then((stat) => {
          webdavClient
            .getFileContents(path, { format: 'text' })
            .then((response) => {
              resolve({
                contents: response,
                lastModifiedAt: new Date(Date.parse(stat.lastmod)).toISOString(),
              });
            })
            .catch((error) => {
              console.error(path, ': get file failed', error);
              reject(fileReadError(error));
            });
        })
        .catch((error) => {
          if (error && error.response && [401, 403].indexOf(error.response.status) !== -1)
            alert(login + '@' + url + ': ' + error.response.statusText);
          console.error(path, ': get stat failed', error);
          reject(fileReadError(error));
        })
    );

  const getFileContents = (path) => {
    if (isEmpty(path)) return Promise.reject('No path given');
    return new Promise((resolve, reject) =>
      getFileContentsAndMetadata(path)
        .then(({ contents }) => resolve(contents))
        .catch(reject)
    );
  };

  const getFileContentsAsBlob = (path) => {
    if (isEmpty(path)) return Promise.reject('No path given');
    return webdavClient.getFileContents(path).then((contents) => new Blob([contents]));
  };

  const deleteFile = (path) =>
    new Promise((resolve, reject) =>
      webdavClient
        .deleteFile(path)
        .then(resolve)
        .catch((error) => {
          if (error && error.response && error.response.status === 404) return;
          console.error(path, ': delete failed', error);
          reject();
        })
    );

  return {
    type: 'WebDAV',
    binaryCacheNamespace: `WebDAV:${url}`,
    isSignedIn,
    getDirectoryListing,
    getMoreDirectoryListing,
    updateFile,
    createFile,
    createAttachmentFile,
    getFileContentsAndMetadata,
    getFileContents,
    getFileContentsAsBlob,
    deleteFile,
  };
};
