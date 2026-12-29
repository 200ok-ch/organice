/* global globalThis */
import { fromJS } from 'immutable';
import {
  ErrorInvalidGrant,
  ErrorUnknown,
  LOCALSTORAGE_STATE,
  OAuth2AuthCodePKCE,
} from '@bity/oauth2-auth-code-pkce';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { NATIVE_OAUTH_REDIRECT_URI, PENDING_OAUTH_SERVICE_FIELD } from '../lib/native_app';
import FileChangedError from './file_changed_error';

// The real plugin object is a Proxy that jest.spyOn cannot wrap.
jest.mock('@capacitor/browser', () => ({ Browser: { open: jest.fn(), close: jest.fn() } }));

import createGitLabSyncBackendClient, {
  createGitlabOAuth,
  NativeOAuth2AuthCodePKCE,
  gitLabProjectIdFromURL,
  parseLinkHeader,
  treeToDirectoryListing,
} from './gitlab_sync_backend_client';

test('Parses GitLab project from URL', () => {
  [
    ['https://gitlab.com/user/foo', 'user%2Ffoo'],
    ['https://gitlab.com/group/subgroup/project', 'group%2Fsubgroup%2Fproject'],
    ['gitlab.com/foo/bar', 'foo%2Fbar'],
    ['gitlab.com/user-but-no-project', undefined],
    ['', undefined],
  ].forEach(([input, expected]) => {
    expect(gitLabProjectIdFromURL(input)).toEqual(expected);
  });
});

test('Parses Link pagination header', () => {
  [
    [null, {}],
    [
      `<https://foo.local>; rel="first", <https://bar.local>; rel="last"`,
      { first: 'https://foo.local', last: 'https://bar.local' },
    ],
  ].forEach(([input, expected]) => {
    expect(parseLinkHeader(input)).toEqual(expected);
  });
});

describe('Converts file tree to directory listing', () => {
  test('Handles a file', () => {
    expect(
      treeToDirectoryListing([
        {
          id: '1eabc98234098234',
          name: 'foo.org',
          type: 'blob',
          // Notice that API response has no leading "/" in path, whereas result does.
          path: 'somewhere/foo.org',
          mode: '100644',
        },
      ])
    ).toEqual(
      fromJS([
        {
          id: '1eabc98234098234',
          name: 'foo.org',
          path: '/somewhere/foo.org',
          isDirectory: false,
        },
      ])
    );
  });

  test('Handles a directory', () => {
    expect(
      treeToDirectoryListing([
        {
          id: '1e8eb8723398',
          name: 'somedir',
          type: 'tree',
          path: 'somedir',
          mode: '040000',
        },
      ])
    ).toEqual(
      fromJS([
        {
          id: '1e8eb8723398',
          name: 'somedir',
          path: '/somedir',
          isDirectory: true,
        },
      ])
    );
  });

  test('Filters a non-org file', () => {
    expect(
      treeToDirectoryListing([
        {
          id: '1eabc98234098234',
          name: 'foo.txt',
          type: 'blob',
          path: 'foo.txt',
          mode: '100644',
        },
      ])
    ).toEqual(fromJS([]));
  });

  test('Sorts correctly', () => {
    const data = [
      {
        id: '93842093',
        name: 'mno',
        type: 'tree',
        path: 'mno',
        mode: '040000',
      },
      {
        id: '0921384',
        name: 'xyz.org',
        type: 'blob',
        path: 'xyz.org',
        mode: '100644',
      },
      {
        id: '123abc',
        name: 'abc.org',
        type: 'blob',
        path: 'abc.org',
        mode: '100644',
      },
    ];
    const names = treeToDirectoryListing(data)
      .toJS()
      .map((it) => it.name);
    expect(names).toEqual(['mno', 'abc.org', 'xyz.org']);
  });
});

describe('isSignedIn', () => {
  const clientWithToken = (getAccessToken) =>
    createGitLabSyncBackendClient({
      decorateFetchHTTPClient: (fetch) => fetch,
      isAuthorized: () => true,
      getAccessToken,
    });

  beforeEach(() => {
    // jsdom has no fetch; `isSignedIn` does not use it.
    globalThis.fetch = jest.fn();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    delete globalThis.fetch;
    jest.restoreAllMocks();
  });

  test('stays signed in when the token cannot be refreshed for lack of network', async () => {
    const client = clientWithToken(() => Promise.reject(new ErrorUnknown()));
    expect(await client.isSignedIn()).toBe(true);
  });

  test('is signed out when GitLab rejects the token', async () => {
    const client = clientWithToken(() => Promise.reject(new ErrorInvalidGrant()));
    expect(await client.isSignedIn()).toBe(false);
  });
});

describe('files', () => {
  const response = (status, body = {}, headers = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(body),
    headers: { get: (name) => headers[name] },
  });
  const client = () =>
    createGitLabSyncBackendClient({
      decorateFetchHTTPClient: (fetch) => (...args) => fetch(...args),
      isAuthorized: () => true,
    });
  // The first request asks for the default branch.
  const projectResponse = response(200, { default_branch: 'main' });

  beforeEach(() => {
    globalThis.fetch = jest.fn();
  });

  afterEach(() => {
    delete globalThis.fetch;
  });

  test('getFileContents rejects without an error when the file does not exist', async () => {
    globalThis.fetch.mockResolvedValueOnce(projectResponse).mockResolvedValueOnce(response(404));
    await expect(client().getFileContents('/a.org')).rejects.toBe(undefined);
  });

  test('getFileContents rejects with an error when GitLab answers 500', async () => {
    globalThis.fetch.mockResolvedValueOnce(projectResponse).mockResolvedValueOnce(response(500));
    await expect(client().getFileContents('/a.org')).rejects.toThrow('Status code: 500');
  });

  test('createFile rejects when GitLab refuses the commit, e.g. because the file exists', async () => {
    globalThis.fetch.mockResolvedValueOnce(projectResponse).mockResolvedValueOnce(response(400));
    await expect(client().createFile('/a.org', '* A\n')).rejects.toThrow('Status code: 400');
  });

  test('a download returns the last commit of the file as the version, not from the cache', async () => {
    const commit = {
      committed_date: '2026-10-09T10:00:00Z',
      authored_date: '2026-10-09T10:00:00Z',
    };
    globalThis.fetch
      .mockResolvedValueOnce(projectResponse)
      .mockResolvedValueOnce(response(200, '* A\n', { 'x-gitlab-last-commit-id': 'commit-1' }))
      .mockResolvedValueOnce(response(200, commit));
    expect(await client().getFileContentsAndMetadata('/a.org')).toEqual({
      contents: '* A\n',
      lastModifiedAt: '2026-10-09T10:00:00.000Z',
      version: 'commit-1',
    });
    expect(globalThis.fetch.mock.calls[1][1].cache).toEqual('no-store');
  });

  const lastAction = () => JSON.parse(globalThis.fetch.mock.calls.slice(-1)[0][1].body).actions[0];

  test('updateFile replaces only the given version', async () => {
    globalThis.fetch.mockResolvedValueOnce(projectResponse).mockResolvedValueOnce(response(201));
    await client().updateFile('/a.org', '* B\n', { version: 'commit-1' });
    expect(lastAction()).toEqual({
      action: 'update',
      file_path: 'a.org',
      content: '* B\n',
      last_commit_id: 'commit-1',
    });
  });

  test('updateFile without a version overwrites the current one', async () => {
    globalThis.fetch.mockResolvedValueOnce(projectResponse).mockResolvedValueOnce(response(201));
    await client().updateFile('/a.org', '* B\n');
    expect(lastAction()).toEqual({ action: 'update', file_path: 'a.org', content: '* B\n' });
  });

  test.each([
    ['updateFile', 'The file has changed since you started editing it: a.org'],
    ['createFile', 'A file with this name already exists'],
  ])('%s rejects with FileChangedError for "%s"', async (method, message) => {
    globalThis.fetch
      .mockResolvedValueOnce(projectResponse)
      .mockResolvedValueOnce(response(400, { message }));
    await expect(client()[method]('/a.org', '* B\n')).rejects.toBeInstanceOf(FileChangedError);
  });

  test.each([
    [400, { message: 'You can only create or edit files when you are on a branch' }],
    [400, { message: { base: ['Something else'] } }],
    [403, { message: '403 Forbidden' }],
  ])('updateFile rejects with other errors as they are: %i %j', async (status, body) => {
    globalThis.fetch
      .mockResolvedValueOnce(projectResponse)
      .mockResolvedValueOnce(response(status, body));
    const error = await client()
      .updateFile('/a.org', '* B\n', { version: 'commit-1' })
      .catch((error) => error);
    expect(error).not.toBeInstanceOf(FileChangedError);
    expect(error.message).toMatch(`Status code: ${status}`);
  });

  test('createFile resolves when GitLab commits', async () => {
    globalThis.fetch.mockResolvedValueOnce(projectResponse).mockResolvedValueOnce(response(201));
    await expect(client().createFile('/a.org', '* A\n')).resolves.toBe(undefined);
  });
});

describe('createGitlabOAuth', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => jest.restoreAllMocks());

  test('uses the library unchanged, redirecting to the web origin, in the browser', () => {
    const oauth = createGitlabOAuth();
    expect(oauth).not.toBeInstanceOf(NativeOAuth2AuthCodePKCE);
    expect(oauth.fetchAuthorizationCode).toBe(OAuth2AuthCodePKCE.prototype.fetchAuthorizationCode);
    expect(oauth.config.redirectUrl).toEqual(window.location.origin);
  });

  test('opens the authorization URL in the in-app browser in the native app', async () => {
    jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    // jsdom has no crypto.subtle.
    jest
      .spyOn(OAuth2AuthCodePKCE, 'generatePKCECodes')
      .mockResolvedValue({ codeChallenge: 'challenge', codeVerifier: 'verifier' });
    const { open } = Browser;
    const oauth = createGitlabOAuth();
    expect(oauth).toBeInstanceOf(NativeOAuth2AuthCodePKCE);
    expect(oauth.config.redirectUrl).toEqual(NATIVE_OAUTH_REDIRECT_URI);

    await oauth.fetchAuthorizationCode();

    expect(open).toHaveBeenCalledTimes(1);
    const url = new URL(open.mock.calls[0][0].url);
    const stored = JSON.parse(localStorage.getItem(LOCALSTORAGE_STATE));
    expect(url.origin + url.pathname).toEqual('https://gitlab.com/oauth/authorize');
    expect(url.searchParams.get('response_type')).toEqual('code');
    expect(url.searchParams.get('redirect_uri')).toEqual(NATIVE_OAUTH_REDIRECT_URI);
    expect(url.searchParams.get('scope')).toEqual('api');
    expect(url.searchParams.get('code_challenge')).toEqual('challenge');
    expect(stored.codeVerifier).toEqual('verifier');
    expect(url.searchParams.get('code_challenge_method')).toEqual('S256');
    expect(stored.stateQueryParam).toHaveLength(32);
    expect(url.searchParams.get('state')).toEqual(stored.stateQueryParam);
    expect(url.searchParams.has('clientSecret')).toBe(true);
    expect(localStorage.getItem(PENDING_OAUTH_SERVICE_FIELD)).toEqual('GitLab');
  });
});
