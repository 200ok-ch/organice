import { deleteBinaryCacheRecord, getBinaryCacheRecord, putBinaryCacheRecord } from './file_store';

export const BINARY_FILE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const inFlightRequests = new Map();
const cacheKeyGenerations = new Map();
let cacheGeneration = 0;

const canUseStaleCache = (error) => {
  if (!error) {
    return false;
  }
  const status = error && (error.status || (error.response && error.response.status));
  return ![401, 403, 404].includes(status);
};

export const getCachedBinaryFile = async (cacheKey, fetchFile, now = Date.now()) => {
  let cachedRecord;
  try {
    cachedRecord = await getBinaryCacheRecord(cacheKey);
  } catch (error) {
    console.warn('Could not read the binary file cache', error);
  }

  const cachedBlob = cachedRecord && cachedRecord.blob;
  if (
    cachedBlob &&
    Number.isFinite(cachedRecord.cachedAt) &&
    now - cachedRecord.cachedAt < BINARY_FILE_CACHE_TTL_MS
  ) {
    return cachedBlob;
  }

  let request = inFlightRequests.get(cacheKey);
  if (!request) {
    const requestCacheGeneration = cacheGeneration;
    const requestKeyGeneration = cacheKeyGenerations.get(cacheKey) || 0;
    request = Promise.resolve()
      .then(fetchFile)
      .then(async (blob) => {
        if (
          requestCacheGeneration === cacheGeneration &&
          requestKeyGeneration === (cacheKeyGenerations.get(cacheKey) || 0)
        ) {
          try {
            await putBinaryCacheRecord({ cacheKey, blob, cachedAt: Date.now() });
          } catch (error) {
            console.warn('Could not save the binary file to IndexedDB', error);
          }
        }
        return blob;
      })
      .finally(() => {
        if (inFlightRequests.get(cacheKey) === request) {
          inFlightRequests.delete(cacheKey);
        }
      });
    inFlightRequests.set(cacheKey, request);
  }

  try {
    return await request;
  } catch (error) {
    if (cachedBlob) {
      if (canUseStaleCache(error)) {
        return cachedBlob;
      }
      await invalidateCachedBinaryFile(cacheKey);
    }
    throw error;
  }
};

export const invalidateCachedBinaryFile = async (cacheKey) => {
  cacheKeyGenerations.set(cacheKey, (cacheKeyGenerations.get(cacheKey) || 0) + 1);
  inFlightRequests.delete(cacheKey);
  try {
    await deleteBinaryCacheRecord(cacheKey);
  } catch (error) {
    console.warn('Could not invalidate the binary file cache', error);
  }
};

export const clearInFlightBinaryFileRequests = () => {
  cacheGeneration += 1;
  cacheKeyGenerations.clear();
  inFlightRequests.clear();
};
