/* global globalThis */
import {
  dropboxDirectoryListing,
  dropboxDirectoryListingSorted,
} from './fixtures/directory_listing';
import { Dropbox } from 'dropbox';
import createDropboxSyncBackendClient from './dropbox_sync_backend_client';

jest.mock('dropbox', () => ({ Dropbox: jest.fn() }));

beforeEach(() => {
  globalThis.fetch = jest.fn();
});

afterEach(() => {
  delete globalThis.fetch;
  localStorage.clear();
});

const { filterAndSortDirectoryListing } = require('./dropbox_sync_backend_client');

test('Filters down to Org files and orders alphabetically', () => {
  expect(filterAndSortDirectoryListing(dropboxDirectoryListing)).toEqual(
    dropboxDirectoryListingSorted
  );
});

test('uploads image attachments without overwriting and returns the resolved path', async () => {
  const file = new Blob([new Uint8Array([0, 137, 80, 78, 71])], { type: 'image/png' });
  const filesUpload = jest
    .fn()
    .mockResolvedValue({ result: { path_display: '/notes/photo (2).png' } });
  Dropbox.mockImplementation(() => ({
    auth: {
      setCodeVerifier: jest.fn(),
      setRefreshToken: jest.fn(),
    },
    filesUpload,
  }));

  const client = createDropboxSyncBackendClient();
  await expect(client.createAttachmentFile('/notes/photo.png', file)).resolves.toBe(
    '/notes/photo (2).png'
  );
  expect(filesUpload).toHaveBeenCalledWith({
    path: '/notes/photo.png',
    contents: file,
    mode: { '.tag': 'add' },
    autorename: true,
  });
});
