/* global globalThis */
import {
  dropboxDirectoryListing,
  dropboxDirectoryListingSorted,
} from './fixtures/directory_listing';
import createDropboxSyncBackendClient, {
  filterAndSortDirectoryListing,
} from './dropbox_sync_backend_client';
import FileChangedError from './file_changed_error';

test('Filters down to Org files and orders alphabetically', () => {
  expect(filterAndSortDirectoryListing(dropboxDirectoryListing)).toEqual(
    dropboxDirectoryListingSorted
  );
});

// With the real SDK, so that the requests and the errors have its shape.
describe('Dropbox files', () => {
  const originalFetch = globalThis.fetch;
  const response = (status, body, headers = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name] },
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
    blob: () => Promise.resolve(new Blob([body])),
  });
  const uploadError = (error, summary) =>
    response(409, { error_summary: summary, error: { '.tag': 'path', reason: error } });
  const conflict = uploadError(
    { '.tag': 'conflict', conflict: { '.tag': 'file' } },
    'path/conflict/file/..'
  );
  const lastUpload = () => {
    const [url, { headers, body }] = globalThis.fetch.mock.calls.slice(-1)[0];
    return { url, body, args: JSON.parse(headers['Dropbox-API-Arg']) };
  };

  beforeEach(() => {
    globalThis.fetch = jest.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test('a download returns the rev as the version', async () => {
    globalThis.fetch.mockResolvedValue(
      response(200, '* A\n', {
        'dropbox-api-result': JSON.stringify({
          rev: 'rev-1',
          server_modified: '2026-10-09T10:00:00Z',
        }),
      })
    );
    expect(await createDropboxSyncBackendClient().getFileContentsAndMetadata('/a.org')).toEqual({
      contents: '* A\n',
      lastModifiedAt: '2026-10-09T10:00:00Z',
      version: 'rev-1',
    });
  });

  test('updateFile replaces only the given version', async () => {
    globalThis.fetch.mockResolvedValue(response(200, {}));
    await createDropboxSyncBackendClient().updateFile('/a.org', '* B\n', { version: 'rev-1' });
    expect(lastUpload()).toEqual({
      url: 'https://content.dropboxapi.com/2/files/upload',
      body: '* B\n',
      args: { path: '/a.org', mode: { '.tag': 'update', update: 'rev-1' }, autorename: false },
    });
  });

  test('updateFile without a version overwrites the current one', async () => {
    globalThis.fetch.mockResolvedValue(response(200, {}));
    await createDropboxSyncBackendClient().updateFile('/a.org', '* B\n');
    expect(lastUpload().args).toEqual({
      path: '/a.org',
      mode: { '.tag': 'overwrite' },
      autorename: false,
    });
  });

  test('createFile does not replace an existing file', async () => {
    globalThis.fetch.mockResolvedValue(response(200, {}));
    await createDropboxSyncBackendClient().createFile('/a.org', '* A\n');
    expect(lastUpload().args).toEqual({
      path: '/a.org',
      mode: { '.tag': 'add' },
      autorename: false,
    });
  });

  test.each(['updateFile', 'createFile'])(
    '%s rejects with FileChangedError on a conflict',
    async (method) => {
      globalThis.fetch.mockResolvedValue(conflict);
      await expect(
        createDropboxSyncBackendClient()[method]('/a.org', '* B\n', { version: 'rev-1' })
      ).rejects.toBeInstanceOf(FileChangedError);
    }
  );

  test.each([
    ['no space', uploadError({ '.tag': 'insufficient_space' }, 'path/insufficient_space/..'), 409],
    ['too many writes', response(429, { error_summary: 'too_many_write_operations/..' }), 429],
    ['a server error', response(500, 'Internal Server Error'), 500],
  ])('updateFile rejects with other errors as they are: %s', async (_, failure, status) => {
    globalThis.fetch.mockResolvedValue(failure);
    const error = await createDropboxSyncBackendClient()
      .updateFile('/a.org', '* B\n', { version: 'rev-1' })
      .catch((error) => error);
    expect(error).not.toBeInstanceOf(FileChangedError);
    expect(error.status).toBe(status);
  });

  test('updateFile rejects without network', async () => {
    globalThis.fetch.mockRejectedValue(new TypeError('Load failed'));
    await expect(
      createDropboxSyncBackendClient().updateFile('/a.org', '* B\n', { version: 'rev-1' })
    ).rejects.toThrow('Load failed');
  });
});
