import { Capacitor, registerPlugin } from '@capacitor/core';
import { fromJS } from 'immutable';
import { applyMiddleware, createStore } from 'redux';
import thunk from 'redux-thunk';

import {
  dropboxRedirectUri,
  gitlabRedirectUri,
  handleOAuthRedirect,
  listenForPendingCaptures,
  persistOAuthSignInStart,
  queryOfRedirect,
  NATIVE_OAUTH_REDIRECT_URI,
  PENDING_OAUTH_SERVICE_FIELD,
} from './native_app';
import { clearPendingCapture } from '../actions/org';
import rootReducer from '../reducers';
import { getPersistedField, readInitialState } from '../util/settings_persister';

jest.mock('@capacitor/core', () => ({
  ...jest.requireActual('@capacitor/core'),
  registerPlugin: jest.fn(),
}));
jest.mock('@capacitor/app', () => ({ App: { addListener: jest.fn() } }));

const flushPromises = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const mockNativeApp = () => jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);

describe('native_app', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => jest.restoreAllMocks());

  describe('dropboxRedirectUri', () => {
    test('is the web origin in the browser', () => {
      expect(dropboxRedirectUri()).toEqual('http://localhost:3000/');
    });

    test('is the custom URL scheme in the native app', () => {
      mockNativeApp();
      expect(dropboxRedirectUri()).toEqual('ch.200ok.organice.dev://oauth');
      expect(dropboxRedirectUri()).toEqual(NATIVE_OAUTH_REDIRECT_URI);
    });
  });

  describe('gitlabRedirectUri', () => {
    test('is the web origin without a trailing slash in the browser', () => {
      expect(gitlabRedirectUri()).toEqual('http://localhost:3000');
      expect(gitlabRedirectUri()).toEqual(window.location.origin);
    });

    test('is the custom URL scheme in the native app', () => {
      mockNativeApp();
      expect(gitlabRedirectUri()).toEqual(NATIVE_OAUTH_REDIRECT_URI);
    });
  });

  describe('persistOAuthSignInStart', () => {
    test('signs in right away in the browser', () => {
      persistOAuthSignInStart('GitLab');
      expect(getPersistedField('authenticatedSyncService')).toEqual('GitLab');
      expect(getPersistedField(PENDING_OAUTH_SERVICE_FIELD)).toBeNull();
    });

    test('only marks the login as pending in the native app', () => {
      mockNativeApp();
      persistOAuthSignInStart('GitLab');
      expect(getPersistedField('authenticatedSyncService')).toBeNull();
      expect(getPersistedField(PENDING_OAUTH_SERVICE_FIELD)).toEqual('GitLab');
    });
  });

  describe('handleOAuthRedirect', () => {
    const redirect = (query) => NATIVE_OAUTH_REDIRECT_URI + query;

    test.each(['Dropbox', 'GitLab'])('signs in to the pending service %s', (service) => {
      mockNativeApp();
      persistOAuthSignInStart(service);
      expect(handleOAuthRedirect(redirect('?code=abc&state=xyz'))).toEqual('/?code=abc&state=xyz');
      expect(getPersistedField('authenticatedSyncService')).toEqual(service);
      expect(getPersistedField(PENDING_OAUTH_SERVICE_FIELD, true)).toBeNull();
    });

    test('stays signed out when the login was denied', () => {
      mockNativeApp();
      persistOAuthSignInStart('GitLab');
      expect(handleOAuthRedirect(redirect('?error=access_denied&state=xyz'))).toBeNull();
      expect(getPersistedField('authenticatedSyncService')).toBeNull();
      expect(getPersistedField(PENDING_OAUTH_SERVICE_FIELD, true)).toBeNull();
    });

    test('ignores a code when no login was started', () => {
      expect(handleOAuthRedirect(redirect('?code=abc'))).toBeNull();
      expect(getPersistedField('authenticatedSyncService')).toBeNull();
    });

    test('ignores other URLs', () => {
      mockNativeApp();
      persistOAuthSignInStart('Dropbox');
      expect(handleOAuthRedirect('https://example.com/?code=abc')).toBeNull();
      expect(getPersistedField(PENDING_OAUTH_SERVICE_FIELD)).toEqual('Dropbox');
    });
  });

  describe('queryOfRedirect', () => {
    test('returns the query including the question mark', () => {
      expect(queryOfRedirect('ch.200ok.organice.dev://oauth?code=abc&state=x')).toEqual(
        '?code=abc&state=x'
      );
    });

    test('returns an empty string without a query', () => {
      expect(queryOfRedirect('ch.200ok.organice.dev://oauth')).toEqual('');
    });
  });
  describe('listenForPendingCaptures', () => {
    beforeEach(() => registerPlugin.mockReset());

    const createSignedInStore = () => {
      const state = readInitialState();
      state.syncBackend = state.syncBackend.set('isAuthenticated', true);
      state.capture = state.capture.set(
        'captureTemplates',
        fromJS([
          {
            description: 'Inbox',
            headerPaths: [],
            iconName: 'inbox',
            id: 'inbox',
            isAvailableInAllOrgFiles: true,
            letter: '',
            file: '/inbox.org',
            orgFilesWhereAvailable: [],
            shouldPrepend: false,
            template: '* TODO %?',
          },
        ])
      );
      return createStore(rootReducer, state, applyMiddleware(thunk));
    };

    const pendingContent = (store) =>
      store.getState().org.present.getIn(['pendingCapture', 'captureContent']);

    test('captures one after the other', async () => {
      mockNativeApp();
      const plugin = {
        drain: jest
          .fn()
          .mockResolvedValueOnce({
            captures: [
              { content: 'First', template: 'Inbox' },
              { content: 'Second', template: 'Inbox' },
            ],
          })
          .mockResolvedValue({ captures: [] }),
        addListener: jest.fn(),
      };
      registerPlugin.mockReturnValue(plugin);
      const store = createSignedInStore();

      listenForPendingCaptures(store);
      await flushPromises();

      expect(registerPlugin).toHaveBeenCalledWith('PendingCapture');
      expect(pendingContent(store)).toEqual('First');

      // Inserting the first capture clears it.
      store.dispatch(clearPendingCapture());
      expect(pendingContent(store)).toEqual('Second');

      store.dispatch(clearPendingCapture());
      expect(store.getState().org.present.get('pendingCapture')).toBeNull();
    });

    test('drains again when the plugin reports a new capture', async () => {
      mockNativeApp();
      const plugin = {
        drain: jest
          .fn()
          .mockResolvedValueOnce({ captures: [] })
          .mockResolvedValueOnce({ captures: [{ content: 'Later', template: 'Inbox' }] }),
        addListener: jest.fn(),
      };
      registerPlugin.mockReturnValue(plugin);
      const store = createSignedInStore();

      listenForPendingCaptures(store);
      await flushPromises();
      expect(store.getState().org.present.get('pendingCapture')).toBeFalsy();

      const [eventName, onPendingCapture] = plugin.addListener.mock.calls[0];
      expect(eventName).toEqual('pendingCapture');
      onPendingCapture();
      await flushPromises();
      expect(pendingContent(store)).toEqual('Later');
    });

    test('does nothing in the browser', () => {
      const store = createSignedInStore();
      listenForPendingCaptures(store);
      expect(registerPlugin).not.toHaveBeenCalled();
    });
  });
});
