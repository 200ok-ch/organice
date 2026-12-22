import { fromJS } from 'immutable';
// Parcel does not resolve the browser export from the package root.
import { createClient, getPatcher } from 'webdav/dist/web/index.js';
import { isEmpty } from 'lodash';
import FileChangedError from './file_changed_error';

// Without this, browsers may answer a GET from their cache for a tenth of
// the time since the file was last changed. `stat` always asks the server:
// it would return the ETag of the current version together with an old
// text, and an upload would replace changes that nobody has seen.
// The library has no option for it.
getPatcher().patch('fetch', (url, options) => fetch(url, { ...options, cache: 'no-store' }));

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

const CONDITIONS_DOCUMENTATION =
  'https://organice.200ok.ch/documentation.html#webdav_conditional_uploads';

// The status that the server answered with. Undefined when there was no
// answer, or none that the browser lets organice see because of CORS.
const statusOf = (error) => error && (error.status || (error.response && error.response.status));

// The ETag, without its quotes. `If-Match` never matches a weak one, and
// some servers have none.
const versionOf = (stat) => (stat.etag && !stat.etag.startsWith('W/') ? stat.etag : undefined);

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

  // Conditional uploads: the server only writes the file if it still is
  // the version that organice knows. Where that does not work, organice
  // uploads without the condition until it is loaded again.
  const unusableHeaders = new Set();
  // The headers that CORS allows for sure.
  const allowedHeaders = new Set();

  const stopUsing = (header, reason) => {
    unusableHeaders.add(header);
    console.warn(
      `organice cannot use the header ${header}: ${reason}. A change made elsewhere at the same moment as an upload can be overwritten. See ${CONDITIONS_DOCUMENTATION}`
    );
  };

  const upload = async (path, contents) => {
    await webdavClient.putFileContents(path, contents, { overwrite: true });
  };

  // Sends a request that has `header`. Any answer, also a refusal, shows
  // that CORS allows the header.
  const sendWith = async (header, request) => {
    try {
      const result = await request();
      allowedHeaders.add(header);
      return result;
    } catch (error) {
      if (statusOf(error)) {
        allowedHeaders.add(header);
      }
      throw error;
    }
  };

  // Browsers report a request that CORS blocks because of a header like
  // one without network. So this compares requests that only differ in the
  // header, and that a server accepts for any folder. On a bad connection,
  // any of them can get lost: the header only counts as blocked when both
  // requests with it fail, and the ones before, between and after them are
  // answered.
  const isBlockedByCors = async (header, value, path) => {
    const folder = path.replace(/[^/]*$/, '') || '/';
    const isAnswered = (request) =>
      request.then(
        () => true,
        (error) => !!statusOf(error)
      );
    const isAnsweredWithout = () => isAnswered(webdavClient.stat(folder));
    const isAnsweredWith = () =>
      isAnswered(
        sendWith(header, () => webdavClient.stat(folder, { headers: { [header]: value } }))
      );
    return (
      !allowedHeaders.has(header) &&
      (await isAnsweredWithout()) &&
      !(await isAnsweredWith()) &&
      (await isAnsweredWithout()) &&
      !(await isAnsweredWith()) &&
      (await isAnsweredWithout())
    );
  };

  // Settles when the server has answered the PUT, and rejects when it
  // failed. Without `version`, whatever is there is overwritten.
  const updateFile = async (path, contents, { version } = {}) => {
    if (!version || unusableHeaders.has('If-Match')) {
      return upload(path, contents);
    }
    let reason;
    try {
      await sendWith('If-Match', () =>
        webdavClient.putFileContents(path, contents, {
          overwrite: true,
          headers: { 'If-Match': `"${version}"` },
        })
      );
      return;
    } catch (error) {
      if (statusOf(error) === 412) {
        reason = 'the server does not recognise its own ETag';
      } else if (!statusOf(error) && (await isBlockedByCors('If-Match', '*', path))) {
        reason = 'CORS does not allow it';
      } else {
        throw error;
      }
    }
    const currentVersion = await webdavClient.stat(path).then(versionOf, () => undefined);
    if (currentVersion !== version) {
      throw new FileChangedError();
    }
    stopUsing('If-Match', reason);
    return upload(path, contents);
  };

  // Never replaces a file that `stat` finds. If that gets no answer, the
  // upload decides: some servers don't let the browser see their 404.
  const createFile = async (path, contents) => {
    const statusOfFile = () => webdavClient.stat(path).then(() => 200, statusOf);
    const rejectIfExists = (exists) => {
      if (exists) {
        throw new FileChangedError('The file already exists.');
      }
    };

    rejectIfExists((await statusOfFile()) === 200);
    if (unusableHeaders.has('If-None-Match')) {
      return upload(path, contents);
    }
    let reason;
    try {
      // Sends `If-None-Match: *`, and resolves with false for the status 412.
      const isWritten = await sendWith('If-None-Match', () =>
        webdavClient.putFileContents(path, contents, { overwrite: false })
      );
      if (isWritten) {
        return;
      }
    } catch (error) {
      if (statusOf(error) || !(await isBlockedByCors('If-None-Match', '"organice"', path))) {
        throw error;
      }
      reason = 'CORS does not allow it';
    }
    const status = await statusOfFile();
    if (reason) {
      rejectIfExists(status === 200);
    } else {
      rejectIfExists(status !== 404);
      reason = 'the server refuses it for a file that does not exist';
    }
    stopUsing('If-None-Match', reason);
    return upload(path, contents);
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
                version: versionOf(stat),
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
