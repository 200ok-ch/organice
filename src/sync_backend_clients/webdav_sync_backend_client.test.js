/* global globalThis */
import { createClient } from 'webdav/dist/web/index.js';
import createWebDAVSyncBackendClient from './webdav_sync_backend_client';
import FileChangedError from './file_changed_error';

// `patched` are the functions of the library that the client replaces.
jest.mock('webdav/dist/web/index.js', () => {
  const patched = {};
  return {
    createClient: jest.fn(),
    getPatcher: () => ({
      patch: (name, method) => {
        patched[name] = method;
      },
    }),
    patched,
  };
});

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
  const PATH = '/notes/a.org';
  const answer = (status) =>
    Object.assign(new Error(`Invalid response: ${status}`), { status, response: { status } });
  const noAnswer = () => new TypeError('Load failed');

  // A server with the file `PATH`, which has the ETag `etag` (`null`: no
  // file). It behaves like a browser that talks to it: with
  // `blockedHeaders`, requests with one of them get no answer, and with
  // `hidesErrors`, neither do refusals.
  const createServer = ({ etag = 'v1', blockedHeaders = [], hidesErrors = false } = {}) => {
    const server = { etag, isOnline: true, contents: null, puts: [] };
    const send = (headers = {}) => {
      if (!server.isOnline || Object.keys(headers).some((name) => blockedHeaders.includes(name))) {
        throw noAnswer();
      }
    };
    const refuse = (status) => {
      throw hidesErrors ? noAnswer() : answer(status);
    };
    server.webdavClient = {
      stat: jest.fn(async (path, { headers } = {}) => {
        send(headers);
        if (path === PATH && server.etag === null) {
          refuse(404);
        }
        return path === PATH ? { etag: server.etag, lastmod: '2026-10-09T10:00:00Z' } : {};
      }),
      getFileContents: jest.fn(async () => server.contents),
      putFileContents: jest.fn(async (path, contents, { overwrite, headers = {} }) => {
        const condition = overwrite ? headers['If-Match'] : '*';
        send(overwrite ? headers : { 'If-None-Match': '*' });
        server.puts.push(condition);
        if (overwrite ? condition && condition !== `"${server.etag}"` : server.etag !== null) {
          if (overwrite || hidesErrors) {
            refuse(412);
          }
          return false;
        }
        server.contents = contents;
        server.etag = `${server.etag}+`;
        return true;
      }),
    };
    createClient.mockReturnValue(server.webdavClient);
    server.client = createWebDAVSyncBackendClient('https://example.com/webdav', 'u', 'p');
    return server;
  };

  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test.each(['createFile', 'updateFile'])('%s rejects when the PUT fails', async (method) => {
    const error = answer(507);
    const server = createServer({ etag: method === 'createFile' ? null : 'v1' });
    server.webdavClient.putFileContents.mockImplementation(() => Promise.reject(error));
    await expect(server.client[method](PATH, '* A\n')).rejects.toBe(error);
  });

  test.each(['createFile', 'updateFile'])(
    '%s resolves only once the PUT is done',
    async (method) => {
      let finishPut;
      const server = createServer({ etag: method === 'createFile' ? null : 'v1' });
      server.webdavClient.putFileContents.mockImplementation(
        () =>
          new Promise((resolve) => {
            finishPut = resolve;
          })
      );
      let settled = false;
      const upload = server.client[method](PATH, '* A\n').then(() => {
        settled = true;
      });
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect(settled).toBe(false);
      finishPut(true);
      await upload;
      expect(settled).toBe(true);
    }
  );

  test('a download returns the ETag as the version', async () => {
    const server = createServer();
    server.contents = '* A\n';
    expect(await server.client.getFileContentsAndMetadata(PATH)).toEqual({
      contents: '* A\n',
      lastModifiedAt: '2026-10-09T10:00:00.000Z',
      version: 'v1',
    });
  });

  test.each([null, 'W/v1'])('a download has no version when the ETag is %s', async (etag) => {
    const server = createServer();
    server.webdavClient.stat.mockResolvedValue({ etag, lastmod: '2026-10-09T10:00:00Z' });
    const { version } = await server.client.getFileContentsAndMetadata(PATH);
    expect(version).toBeUndefined();
  });

  // It would return an old text for the current ETag.
  test('requests do not use the cache of the browser', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = jest.fn();
    const { patched } = jest.requireMock('webdav/dist/web/index.js');
    patched.fetch('https://example.com/webdav/a.org', { method: 'GET' });
    expect(globalThis.fetch).toHaveBeenCalledWith('https://example.com/webdav/a.org', {
      method: 'GET',
      cache: 'no-store',
    });
    globalThis.fetch = originalFetch;
  });

  describe('updateFile', () => {
    test('replaces only the given version', async () => {
      const server = createServer();
      await server.client.updateFile(PATH, '* B\n', { version: 'v1' });
      expect(server.puts).toEqual(['"v1"']);
      expect(server.contents).toEqual('* B\n');
      expect(server.webdavClient.stat).not.toHaveBeenCalled();
    });

    test('without a version overwrites the current one', async () => {
      const server = createServer();
      await server.client.updateFile(PATH, '* B\n');
      expect(server.puts).toEqual([undefined]);
      expect(server.contents).toEqual('* B\n');
    });

    test.each([
      ['another version', 'v2'],
      ['a version that is too new for a strong ETag', 'W/v2'],
      ['no file', null],
    ])('rejects with FileChangedError when the server has %s', async (_, etag) => {
      const server = createServer({ etag });
      await expect(
        server.client.updateFile(PATH, '* B\n', { version: 'v1' })
      ).rejects.toBeInstanceOf(FileChangedError);
      expect(server.contents).toBe(null);
      expect(server.puts).toEqual(['"v1"']);
      expect(console.warn).not.toHaveBeenCalled();
    });

    test('uploads without the condition when CORS blocks the header', async () => {
      const server = createServer({ blockedHeaders: ['If-Match'] });
      await server.client.updateFile(PATH, '* B\n', { version: 'v1' });
      expect(server.contents).toEqual('* B\n');
      expect(console.warn).toHaveBeenCalledTimes(1);
      expect(console.warn.mock.calls[0][0]).toMatch(/If-Match: CORS does not allow it/);

      // And does not try again
      server.webdavClient.stat.mockClear();
      await server.client.updateFile(PATH, '* C\n', { version: 'v1+' });
      expect(server.contents).toEqual('* C\n');
      expect(server.puts).toEqual([undefined, undefined]);
      expect(server.webdavClient.stat).not.toHaveBeenCalled();
    });

    test('rejects when CORS blocks the header and the file changed', async () => {
      const server = createServer({ etag: 'v2', blockedHeaders: ['If-Match'] });
      await expect(
        server.client.updateFile(PATH, '* B\n', { version: 'v1' })
      ).rejects.toBeInstanceOf(FileChangedError);
      expect(server.puts).toEqual([]);
    });

    test('uploads without the condition when the server refuses its own ETag', async () => {
      const server = createServer();
      server.webdavClient.putFileContents.mockImplementation(async (_, contents, { headers }) => {
        if (headers) {
          throw answer(412);
        }
        server.contents = contents;
        return true;
      });
      await server.client.updateFile(PATH, '* B\n', { version: 'v1' });
      expect(server.contents).toEqual('* B\n');
      expect(console.warn).toHaveBeenCalledTimes(1);
    });

    test('keeps the condition after an upload without network', async () => {
      const server = createServer();
      server.isOnline = false;
      await expect(server.client.updateFile(PATH, '* B\n', { version: 'v1' })).rejects.toThrow(
        'Load failed'
      );
      server.isOnline = true;
      server.etag = 'v2';
      await expect(
        server.client.updateFile(PATH, '* B\n', { version: 'v1' })
      ).rejects.toBeInstanceOf(FileChangedError);
      expect(console.warn).not.toHaveBeenCalled();
    });

    // `requests` are answered after the network is gone during the PUT.
    test.each([0, 1, 2, 3, 4, 5])(
      'keeps the condition when the network comes back after %i more requests',
      async (requests) => {
        const server = createServer({ etag: 'v2' });
        const stat = server.webdavClient.stat.getMockImplementation();
        let remaining = requests;
        server.isOnline = false;
        server.webdavClient.stat.mockImplementation((...args) => {
          server.isOnline = remaining <= 0;
          remaining -= 1;
          return stat(...args);
        });
        await expect(server.client.updateFile(PATH, '* B\n', { version: 'v1' })).rejects.toThrow(
          'Load failed'
        );
        expect(server.contents).toBe(null);
        expect(console.warn).not.toHaveBeenCalled();
      }
    );

    // Loses the next upload, and of the requests after it the ones with
    // the numbers `lost`.
    const loseUploadAnd = (server, lost) => {
      server.webdavClient.putFileContents.mockRejectedValueOnce(noAnswer());
      const stat = server.webdavClient.stat.getMockImplementation();
      let requests = 0;
      server.webdavClient.stat.mockImplementation(async (...args) => {
        requests += 1;
        if (lost.includes(requests)) {
          throw noAnswer();
        }
        return stat(...args);
      });
    };

    test.each([[[1]], [[2]], [[3]], [[4]], [[5]], [[1, 2]], [[2, 3]], [[3, 4]], [[2, 5]]])(
      'keeps the condition when the upload and the requests %j after it are lost',
      async (lost) => {
        const server = createServer();
        loseUploadAnd(server, lost);
        await expect(server.client.updateFile(PATH, '* B\n', { version: 'v1' })).rejects.toThrow(
          'Load failed'
        );

        server.etag = 'v2';
        await expect(
          server.client.updateFile(PATH, '* B\n', { version: 'v1' })
        ).rejects.toBeInstanceOf(FileChangedError);
        expect(server.contents).toBe(null);
        expect(console.warn).not.toHaveBeenCalled();
      }
    );

    test('keeps the condition once the server has answered one, whatever is lost later', async () => {
      const server = createServer();
      await server.client.updateFile(PATH, '* B\n', { version: 'v1' });
      // Exactly the requests with the header
      loseUploadAnd(server, [2, 4]);
      await expect(server.client.updateFile(PATH, '* C\n', { version: 'v1+' })).rejects.toThrow(
        'Load failed'
      );
      expect(server.contents).toEqual('* B\n');
      expect(console.warn).not.toHaveBeenCalled();
    });

    // E.g. `add_header` of nginx without `always`: the browser reports the
    // refusal like a request without network.
    test('does not overwrite a change when CORS hides the refusal', async () => {
      const server = createServer({ etag: 'v2', hidesErrors: true });
      await expect(server.client.updateFile(PATH, '* B\n', { version: 'v1' })).rejects.toThrow(
        'Load failed'
      );
      expect(server.contents).toBe(null);
      expect(console.warn).not.toHaveBeenCalled();
    });
  });

  describe('createFile', () => {
    test('creates a file only if there is none', async () => {
      const server = createServer({ etag: null });
      await server.client.createFile(PATH, '* A\n');
      expect(server.puts).toEqual(['*']);
      expect(server.contents).toEqual('* A\n');
    });

    test('rejects with FileChangedError when the file exists', async () => {
      const server = createServer();
      await expect(server.client.createFile(PATH, '* A\n')).rejects.toBeInstanceOf(
        FileChangedError
      );
      expect(server.puts).toEqual([]);
    });

    // Another client creates it after the first request.
    const createMeanwhile = (server) => {
      const stat = server.webdavClient.stat.getMockImplementation();
      server.webdavClient.stat.mockImplementationOnce((...args) =>
        stat(...args).finally(() => (server.etag = 'v1'))
      );
    };

    test('rejects with FileChangedError when the file was created meanwhile', async () => {
      const server = createServer({ etag: null });
      createMeanwhile(server);
      await expect(server.client.createFile(PATH, '* A\n')).rejects.toBeInstanceOf(
        FileChangedError
      );
      expect(server.contents).toBe(null);
    });

    test('does not overwrite a file whose refusal is followed by a lost connection', async () => {
      const server = createServer({ etag: null });
      createMeanwhile(server);
      const put = server.webdavClient.putFileContents.getMockImplementation();
      server.webdavClient.putFileContents.mockImplementationOnce(async (...args) => {
        const isWritten = await put(...args);
        server.webdavClient.stat.mockRejectedValueOnce(noAnswer());
        return isWritten;
      });
      await expect(server.client.createFile(PATH, '* A\n')).rejects.toBeInstanceOf(
        FileChangedError
      );
      expect(server.contents).toBe(null);
    });

    test('uploads without the condition when CORS blocks the header', async () => {
      const server = createServer({ etag: null, blockedHeaders: ['If-None-Match'] });
      await server.client.createFile(PATH, '* A\n');
      expect(server.contents).toEqual('* A\n');
      expect(console.warn).toHaveBeenCalledTimes(1);

      // Still not for a file that exists
      await expect(server.client.createFile(PATH, '* B\n')).rejects.toBeInstanceOf(
        FileChangedError
      );
      expect(server.contents).toEqual('* A\n');
    });

    test.each([[[]], [['If-None-Match']]])(
      'creates a file when CORS hides that there is none, and blocks %j',
      async (blockedHeaders) => {
        const server = createServer({ etag: null, hidesErrors: true, blockedHeaders });
        await server.client.createFile(PATH, '* A\n');
        expect(server.contents).toEqual('* A\n');
      }
    );
  });
});
