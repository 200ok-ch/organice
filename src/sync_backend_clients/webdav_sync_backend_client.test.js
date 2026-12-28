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
  const readBlobBytes = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(Array.from(new Uint8Array(reader.result)));
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });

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

  test('reads binary file contents as a Blob', async () => {
    const bytes = new Uint8Array([0, 137, 80, 78, 71, 255]);
    const getFileContents = jest.fn().mockResolvedValue(bytes);
    createClient.mockReturnValue({ getFileContents });

    const client = createWebDAVSyncBackendClient('https://example.com/webdav', 'u', 'p');
    const blob = await client.getFileContentsAsBlob('/images/example.png');

    expect(getFileContents).toHaveBeenCalledWith('/images/example.png');
    expect(blob).toBeInstanceOf(Blob);
    expect(await readBlobBytes(blob)).toEqual(Array.from(bytes));
  });
});

describe('WebDAV attachment uploads', () => {
  test('adds a suffix rather than overwriting an existing attachment', async () => {
    const putFileContents = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    createClient.mockReturnValue({ putFileContents });

    const client = createWebDAVSyncBackendClient('https://example.com/webdav', 'u', 'p');
    const imageBytes = [0, 137, 80, 78, 71];
    const image = new Blob([new Uint8Array(imageBytes)], { type: 'image/png' });
    const expectedContents = new Uint8Array(imageBytes).buffer;

    await expect(client.createAttachmentFile('/notes/photo.png', image)).resolves.toBe(
      '/notes/photo (2).png'
    );
    expect(putFileContents).toHaveBeenNthCalledWith(1, '/notes/photo.png', expectedContents, {
      overwrite: false,
    });
    expect(putFileContents).toHaveBeenNthCalledWith(2, '/notes/photo (2).png', expectedContents, {
      overwrite: false,
    });
  });
});
