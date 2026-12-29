import { createClient } from 'webdav/dist/web/index.js';
import createWebDAVSyncBackendClient from './webdav_sync_backend_client';

jest.mock('webdav/dist/web/index.js', () => ({ createClient: jest.fn() }));

describe('isSignedIn', () => {
  const clientFailingWith = (error) => {
    createClient.mockReturnValue({ getDirectoryContents: () => Promise.reject(error) });
    return createWebDAVSyncBackendClient('https://example.com/webdav', 'u', 'p');
  };

  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('is signed in when the root folder can be read', async () => {
    createClient.mockReturnValue({ getDirectoryContents: () => Promise.resolve([]) });
    const client = createWebDAVSyncBackendClient('https://example.com/webdav', 'u', 'p');
    expect(await client.isSignedIn()).toBe(true);
  });

  test('stays signed in when the server cannot be reached', async () => {
    expect(await clientFailingWith(new Error('Network Error')).isSignedIn()).toBe(true);
  });

  test('stays signed in on a server error', async () => {
    const error = Object.assign(new Error('Request failed'), { response: { status: 503 } });
    expect(await clientFailingWith(error).isSignedIn()).toBe(true);
  });

  test.each([401, 403, 404])('is signed out when the server answers %i', async (status) => {
    const error = Object.assign(new Error('Request failed'), { response: { status } });
    expect(await clientFailingWith(error).isSignedIn()).toBe(false);
  });
});

describe('WebDAV file reads', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test.each(['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'])(
    'preserves the offline message for %s',
    async (message) => {
      createClient.mockReturnValue({
        stat: () => Promise.resolve({}),
        getFileContents: () => Promise.reject(new TypeError(message)),
      });
      const client = createWebDAVSyncBackendClient('https://example.com/webdav', 'u', 'p');
      await expect(client.getFileContents('/file.org')).rejects.toThrow('Network Error');
    }
  );

  test('distinguishes a missing file from a failed request', async () => {
    createClient.mockReturnValue({
      stat: () => Promise.reject(Object.assign(new Error(), { response: { status: 404 } })),
    });
    const client = createWebDAVSyncBackendClient('https://example.com/webdav', 'u', 'p');
    await expect(client.getFileContents('/missing.org')).rejects.toBeUndefined();
  });
});

describe('WebDAV uploads', () => {
  const clientWithPut = (putFileContents) => {
    createClient.mockReturnValue({ putFileContents });
    return createWebDAVSyncBackendClient('https://example.com/webdav', 'u', 'p');
  };

  test.each(['createFile', 'updateFile'])('%s rejects when the PUT fails', async (method) => {
    const error = Object.assign(new Error('Request failed'), { response: { status: 507 } });
    const client = clientWithPut(jest.fn(() => Promise.reject(error)));
    await expect(client[method]('/a.org', '* A\n')).rejects.toBe(error);
  });

  test.each(['createFile', 'updateFile'])(
    '%s resolves only once the PUT is done',
    async (method) => {
      let finishPut;
      const putFileContents = jest.fn(
        () =>
          new Promise((resolve) => {
            finishPut = resolve;
          })
      );
      const client = clientWithPut(putFileContents);
      let settled = false;
      const upload = client[method]('/a.org', '* A\n').then(() => {
        settled = true;
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(settled).toBe(false);
      finishPut(true);
      await upload;
      expect(settled).toBe(true);
      expect(putFileContents).toHaveBeenCalledWith('/a.org', '* A\n', { overwrite: true });
    }
  );
});
