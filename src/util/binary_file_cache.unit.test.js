/* global globalThis */

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import {
  BINARY_FILE_CACHE_TTL_MS,
  clearInFlightBinaryFileRequests,
  getCachedBinaryFile,
} from './binary_file_cache';
import * as fileStore from './file_store';

const cloneForFakeIndexedDb = (value) => {
  if (value instanceof Blob) {
    return value.slice(0, value.size, value.type);
  }
  if (Array.isArray(value)) {
    return value.map(cloneForFakeIndexedDb);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [key, cloneForFakeIndexedDb(nestedValue)])
    );
  }
  return value;
};

if (typeof globalThis.structuredClone === 'undefined') {
  globalThis.structuredClone = cloneForFakeIndexedDb;
}

const readBlobAsText = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('loadend', () => resolve(reader.result));
    reader.addEventListener('error', () => reject(reader.error));
    reader.readAsText(blob);
  });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  fileStore.resetFileStoreConnection();
});

afterEach(() => {
  fileStore.resetFileStoreConnection();
});

describe('binary file cache', () => {
  test('caches a fetched Blob and reuses it while fresh', async () => {
    const blob = new Blob(['image bytes'], { type: 'image/png' });
    const fetchFile = jest.fn().mockResolvedValue(blob);

    const first = await getCachedBinaryFile('GitLab:project:/image.png', fetchFile);
    const cached = await getCachedBinaryFile(
      'GitLab:project:/image.png',
      jest.fn().mockRejectedValue(new Error('should not fetch'))
    );

    expect(first).toBe(blob);
    expect(await readBlobAsText(cached)).toBe('image bytes');
    expect(fetchFile).toHaveBeenCalledTimes(1);
  });

  test('refreshes an expired entry', async () => {
    const cacheKey = 'GitLab:project:/image.png';
    await fileStore.putBinaryCacheRecord({
      cacheKey,
      blob: new Blob(['old bytes']),
      cachedAt: Date.now() - BINARY_FILE_CACHE_TTL_MS - 1,
    });
    const fetchFile = jest.fn().mockResolvedValue(new Blob(['new bytes']));

    const result = await getCachedBinaryFile(cacheKey, fetchFile);

    expect(await readBlobAsText(result)).toBe('new bytes');
    expect(fetchFile).toHaveBeenCalledTimes(1);
    expect(await readBlobAsText((await fileStore.getBinaryCacheRecord(cacheKey)).blob)).toBe(
      'new bytes'
    );
  });

  test('serves an expired cached file when refresh fails offline', async () => {
    const cacheKey = 'GitLab:project:/image.png';
    await fileStore.putBinaryCacheRecord({
      cacheKey,
      blob: new Blob(['cached bytes']),
      cachedAt: Date.now() - BINARY_FILE_CACHE_TTL_MS - 1,
    });

    const result = await getCachedBinaryFile(
      cacheKey,
      jest.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    );

    expect(await readBlobAsText(result)).toBe('cached bytes');
  });

  test('does not serve a cached file when the backend says it is missing', async () => {
    const cacheKey = 'GitLab:project:/image.png';
    await fileStore.putBinaryCacheRecord({
      cacheKey,
      blob: new Blob(['cached bytes']),
      cachedAt: Date.now() - BINARY_FILE_CACHE_TTL_MS - 1,
    });
    const notFound = Object.assign(new Error('Not found'), { status: 404 });

    await expect(getCachedBinaryFile(cacheKey, jest.fn().mockRejectedValue(notFound))).rejects.toBe(
      notFound
    );
    expect(await fileStore.getBinaryCacheRecord(cacheKey)).toBeUndefined();
  });

  test('does not cache a request that completes after sign-out', async () => {
    const cacheKey = 'GitLab:project:/image.png';
    let completeFetch;
    let signalFetchStarted;
    const fetchStarted = new Promise((resolve) => {
      signalFetchStarted = resolve;
    });
    const request = getCachedBinaryFile(
      cacheKey,
      () =>
        new Promise((resolve) => {
          completeFetch = resolve;
          signalFetchStarted();
        })
    );
    await fetchStarted;

    clearInFlightBinaryFileRequests();
    completeFetch(new Blob(['private image']));
    await request;

    expect(await fileStore.getBinaryCacheRecord(cacheKey)).toBeUndefined();
  });
});
