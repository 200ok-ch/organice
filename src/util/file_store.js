// Local copies of Org files, kept in IndexedDB. localStorage is limited
// to about 2.6 million characters on iOS Safari, which a few large Org
// files exceed. IndexedDB may use a large share of the free disk space.
//
// One record per Org file:
//   { path, contents, isDirty, lastSyncAt, updatedAt }
// Contents and the dirty flag live in the same record, so they are always
// written together. Otherwise unsynced edits could be stored while the
// flag marking them as unsynced is lost.
//
// Binary files are cached separately:
//   { cacheKey, blob, cachedAt, lastAccessedAt }
//
// The last known listing of every visited folder, for browsing offline:
//   { path, listing, savedAt }
// `listing` holds the entries as plain objects: { id, name, isDirectory, path }.

// Some WebKit versions never answer `indexedDB.open`. Treat that as
// IndexedDB not being available instead of waiting forever.
const OPEN_TIMEOUT_MS = 5000;

const DB_NAME = 'organice';
const DB_VERSION = 3;
const STORE_NAME = 'files';
const LISTINGS_STORE_NAME = 'listings';
const BINARY_CACHE_STORE_NAME = 'binaryCache';

let databasePromise = null;
let openDatabase = null;

const requestToPromise = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const transactionDone = (transaction) =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });

// Resolves with the database, or with `null` when IndexedDB is not
// available (for example in some private browsing modes). Callers then
// keep files in memory only.
export const openFileStore = () => {
  if (!databasePromise) {
    databasePromise = new Promise((resolve) => {
      const timeout = setTimeout(() => {
        console.warn('Opening IndexedDB timed out');
        resolve(null);
      }, OPEN_TIMEOUT_MS);
      const resolveOnce = (database) => {
        clearTimeout(timeout);
        resolve(database);
      };
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        resolveOnce(null);
        return;
      }
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const database = request.result;
          [STORE_NAME, LISTINGS_STORE_NAME].forEach((name) => {
            if (!database.objectStoreNames.contains(name)) {
              database.createObjectStore(name, { keyPath: 'path' });
            }
          });
          if (!database.objectStoreNames.contains(BINARY_CACHE_STORE_NAME)) {
            database.createObjectStore(BINARY_CACHE_STORE_NAME, { keyPath: 'cacheKey' });
          }
        };
        request.onsuccess = () => {
          const database = request.result;
          openDatabase = database;
          // Another tab upgrading or deleting the database: let it.
          database.onversionchange = () => {
            database.close();
            openDatabase = null;
            databasePromise = null;
          };
          resolveOnce(database);
        };
        request.onerror = () => {
          console.warn('Could not open IndexedDB', request.error);
          resolveOnce(null);
        };
        request.onblocked = () => resolveOnce(null);
      } catch (error) {
        console.warn('Could not open IndexedDB', error);
        resolveOnce(null);
      }
    });
  }
  return databasePromise;
};

const withStore = async (mode, callback, storeName = STORE_NAME) => {
  const database = await openFileStore();
  if (!database) {
    throw new Error('IndexedDB is not available');
  }
  const transaction = database.transaction(storeName, mode);
  const done = transactionDone(transaction);
  try {
    callback(transaction.objectStore(storeName));
  } catch (error) {
    // E.g. an invalid key. Don't leave a half-done transaction behind.
    done.catch(() => {});
    transaction.abort();
    throw error;
  }
  await done;
};

export const getAllFileRecords = async () => {
  const database = await openFileStore();
  if (!database) {
    return [];
  }
  const transaction = database.transaction(STORE_NAME, 'readonly');
  return requestToPromise(transaction.objectStore(STORE_NAME).getAll());
};

export const getFileRecord = async (path) => {
  const database = await openFileStore();
  if (!database) {
    return undefined;
  }
  const transaction = database.transaction(STORE_NAME, 'readonly');
  return requestToPromise(transaction.objectStore(STORE_NAME).get(path));
};

const putRecord = (record) =>
  withStore('readwrite', (store) => {
    store.put({ ...record, updatedAt: new Date().toISOString() });
  });

export const deleteFileRecord = (path) => withStore('readwrite', (store) => store.delete(path));

// Deletes the record of `path` unless it has unsynced edits. Checks and
// deletes in one transaction, so a save that makes the record dirty in
// between cannot be lost.
export const deleteFileRecordIfClean = (path) =>
  withStore('readwrite', (store) => {
    const request = store.get(path);
    request.onsuccess = () => {
      if (request.result && !request.result.isDirty) {
        store.delete(path);
      }
    };
  });

const isQuotaExceeded = (error) => !!error && error.name === 'QuotaExceededError';

// When the browser refuses a write for lack of space, drop local copies
// that can be downloaded again: oldest first, never a copy with unsynced
// edits, never a protected path (e.g. files loaded on startup).
const evictAndRetry = async (record, protectedPaths, originalError) => {
  const records = await getAllFileRecords();
  const evictable = records
    .filter(({ path, isDirty }) => !isDirty && path !== record.path && !protectedPaths.has(path))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : 1));

  for (const { path } of evictable) {
    await deleteFileRecordIfClean(path);
    try {
      await putRecord(record);
      return;
    } catch (error) {
      if (!isQuotaExceeded(error)) {
        throw error;
      }
    }
  }
  throw originalError;
};

export const putFileRecord = async (record, { protectedPaths = new Set() } = {}) => {
  try {
    await putRecord(record);
  } catch (error) {
    if (!isQuotaExceeded(error)) {
      throw error;
    }
    await evictAndRetry(record, protectedPaths, error);
  }
};

// Changes some fields of an existing record in one transaction. Does
// nothing when there is no record for `path`: without contents, the
// other fields are meaningless.
export const updateFileRecord = (path, changes) =>
  withStore('readwrite', (store) => {
    const request = store.get(path);
    request.onsuccess = () => {
      if (request.result) {
        store.put({ ...request.result, ...changes, updatedAt: new Date().toISOString() });
      }
    };
  });

export const getListingRecord = async (path) => {
  const database = await openFileStore();
  if (!database) {
    return undefined;
  }
  const transaction = database.transaction(LISTINGS_STORE_NAME, 'readonly');
  return requestToPromise(transaction.objectStore(LISTINGS_STORE_NAME).get(path));
};

export const putListingRecord = (record) =>
  withStore(
    'readwrite',
    (store) => {
      store.put({ ...record, savedAt: new Date().toISOString() });
    },
    LISTINGS_STORE_NAME
  );

export const getBinaryCacheRecord = async (cacheKey) => {
  const database = await openFileStore();
  if (!database) {
    return undefined;
  }
  const transaction = database.transaction(BINARY_CACHE_STORE_NAME, 'readwrite');
  const done = transactionDone(transaction);
  const store = transaction.objectStore(BINARY_CACHE_STORE_NAME);
  let record;
  try {
    record = await requestToPromise(store.get(cacheKey));
  } catch (error) {
    done.catch(() => {});
    throw error;
  }
  if (record) {
    store.put({ ...record, lastAccessedAt: Date.now() });
  }
  try {
    await done;
  } catch (error) {
    console.warn('Could not update binary cache access time', error);
  }
  return record;
};

export const getAllBinaryCacheRecords = async () => {
  const database = await openFileStore();
  if (!database) {
    return [];
  }
  const transaction = database.transaction(BINARY_CACHE_STORE_NAME, 'readonly');
  return requestToPromise(transaction.objectStore(BINARY_CACHE_STORE_NAME).getAll());
};

export const deleteBinaryCacheRecord = (cacheKey) =>
  withStore('readwrite', (store) => store.delete(cacheKey), BINARY_CACHE_STORE_NAME);

const putBinaryCacheRecordOnce = (record) =>
  withStore(
    'readwrite',
    (store) => {
      const now = Date.now();
      store.put({
        ...record,
        cachedAt: record.cachedAt || now,
        lastAccessedAt: now,
      });
    },
    BINARY_CACHE_STORE_NAME
  );

const evictBinaryCacheAndRetry = async (record, originalError) => {
  const records = await getAllBinaryCacheRecords();
  const oldestFirst = records.sort(
    (a, b) => (a.lastAccessedAt || a.cachedAt || 0) - (b.lastAccessedAt || b.cachedAt || 0)
  );

  for (const { cacheKey } of oldestFirst) {
    await deleteBinaryCacheRecord(cacheKey);
    try {
      await putBinaryCacheRecordOnce(record);
      return;
    } catch (error) {
      if (!isQuotaExceeded(error)) {
        throw error;
      }
    }
  }
  throw originalError;
};

export const putBinaryCacheRecord = async (record) => {
  try {
    await putBinaryCacheRecordOnce(record);
  } catch (error) {
    if (!isQuotaExceeded(error)) {
      throw error;
    }
    await evictBinaryCacheAndRetry(record, error);
  }
};

// Paths with a local copy and folders with a saved listing: what can be
// opened offline. Reads only the keys, not the file contents.
export const getOfflinePaths = async () => {
  const database = await openFileStore();
  if (!database) {
    return { files: [], folders: [] };
  }
  const transaction = database.transaction([STORE_NAME, LISTINGS_STORE_NAME], 'readonly');
  const [files, folders] = await Promise.all([
    requestToPromise(transaction.objectStore(STORE_NAME).getAllKeys()),
    requestToPromise(transaction.objectStore(LISTINGS_STORE_NAME).getAllKeys()),
  ]);
  return { files, folders };
};

export const clearFileStore = async () => {
  const database = await openFileStore();
  if (!database) {
    return;
  }
  const transaction = database.transaction(
    [STORE_NAME, LISTINGS_STORE_NAME, BINARY_CACHE_STORE_NAME],
    'readwrite'
  );
  transaction.objectStore(STORE_NAME).clear();
  transaction.objectStore(LISTINGS_STORE_NAME).clear();
  transaction.objectStore(BINARY_CACHE_STORE_NAME).clear();
  await transactionDone(transaction);
};

// Only for tests: forget the cached connection.
export const resetFileStoreConnection = () => {
  if (openDatabase) {
    openDatabase.close();
    openDatabase = null;
  }
  databasePromise = null;
};
