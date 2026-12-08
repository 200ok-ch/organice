import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { List, Map, fromJS } from 'immutable';
import { applyMiddleware, createStore } from 'redux';
import { ActionCreators } from 'redux-undo';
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
import { insertPendingCapture } from '../actions/org';
import { parseOrg } from './parse_org';
import rootReducer from '../reducers';
import { getPersistedField, readInitialState } from '../util/settings_persister';

// A stand-in for the native store of ios/App/App/SiriCapture.swift.
let mockStoredCaptures = [];
const mockPlugin = {
  list: () => Promise.resolve({ captures: [...mockStoredCaptures] }),
  remove: ({ id }) => {
    mockStoredCaptures = mockStoredCaptures.filter((capture) => capture.id !== id);
    return Promise.resolve();
  },
  addListener: jest.fn(),
};
jest.mock('@capacitor/core', () => {
  const actual = jest.requireActual('@capacitor/core');
  return {
    ...actual,
    registerPlugin: (name) =>
      name === 'PendingCapture' ? mockPlugin : actual.registerPlugin(name),
  };
});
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
    const inboxTemplate = fromJS({
      description: 'Inbox',
      headerPaths: ['Inbox'],
      iconName: 'inbox',
      id: 'inbox',
      isAvailableInAllOrgFiles: true,
      letter: '',
      file: '/inbox.org',
      orgFilesWhereAvailable: [],
      shouldPrepend: false,
      template: '* %?',
    });

    const createStoreWith = ({ isAuthenticated = true, templates = [inboxTemplate] } = {}) => {
      const state = readInitialState();
      state.base = state.base.set('online', false);
      state.syncBackend = state.syncBackend.set('isAuthenticated', isAuthenticated);
      state.capture = state.capture.set('captureTemplates', List(templates));
      state.org.present = state.org.present
        .set('path', '/inbox.org')
        .set('files', Map({ '/inbox.org': parseOrg('* Inbox\n') }));
      const store = createStore(rootReducer, state, applyMiddleware(thunk));
      // Like OrgFile, which inserts as soon as a capture is pending.
      let isInserting = false;
      store.subscribe(() => {
        if (isInserting || !store.getState().org.present.get('pendingCapture')) return;
        isInserting = true;
        store.dispatch(insertPendingCapture());
        isInserting = false;
      });
      return store;
    };

    const storeCaptures = (...contents) => {
      mockStoredCaptures = contents.map((content) => ({
        id: `${content}-${Math.random()}`,
        content,
        template: 'Inbox',
      }));
    };

    const settle = async () => {
      for (let i = 0; i < 5; i++) {
        await flushPromises();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };

    const titles = (store) =>
      store
        .getState()
        .org.present.getIn(['files', '/inbox.org', 'headers'])
        .map((header) => header.getIn(['titleLine', 'rawTitle']))
        .toJS();
    const storedContents = () => mockStoredCaptures.map(({ content }) => content);
    const loadingMessage = (store) => store.getState().base.get('loadingMessage');
    const appListener = (eventName) =>
      App.addListener.mock.calls.filter(([name]) => name === eventName).pop()[1];

    beforeEach(() => {
      mockStoredCaptures = [];
      mockPlugin.addListener.mockClear();
      App.addListener.mockClear();
    });

    test('inserts queued captures one after the other, each undoable on its own', async () => {
      mockNativeApp();
      storeCaptures('First', 'Second');
      const store = createStoreWith();

      listenForPendingCaptures(store);
      await settle();

      expect(titles(store)).toEqual(['Inbox', 'First', 'Second']);
      expect(storedContents()).toEqual([]);

      store.dispatch(ActionCreators.undo());
      expect(titles(store)).toEqual(['Inbox', 'First']);
      expect(store.getState().org.present.get('pendingCapture')).toBeNull();
      await settle();
      expect(titles(store)).toEqual(['Inbox', 'First']);
    });

    test('keeps captures stored while signed out, with one message', async () => {
      mockNativeApp();
      storeCaptures('Buy milk', 'Call mum');
      const store = createStoreWith({ isAuthenticated: false });

      listenForPendingCaptures(store);
      await settle();

      expect(titles(store)).toEqual(['Inbox']);
      expect(storedContents()).toEqual(['Buy milk', 'Call mum']);
      expect(loadingMessage(store)).toEqual(
        'Could not capture "Buy milk": sign in first. organice tries again the next time it is opened.'
      );
    });

    test('a failing capture does not block the ones after it', async () => {
      mockNativeApp();
      mockStoredCaptures = [
        { id: 'groceries', content: 'Buy milk', template: 'Groceries' },
        { id: 'inbox', content: 'Call mum', template: 'Inbox' },
      ];
      const store = createStoreWith();

      listenForPendingCaptures(store);
      await settle();

      expect(titles(store)).toEqual(['Inbox', 'Call mum']);
      expect(storedContents()).toEqual(['Buy milk']);
      expect(loadingMessage(store)).toContain('Could not capture "Buy milk"');
    });

    test('captures again when the app is resumed', async () => {
      mockNativeApp();
      const store = createStoreWith();

      listenForPendingCaptures(store);
      await settle();
      expect(titles(store)).toEqual(['Inbox']);

      storeCaptures('Buy milk');
      appListener('resume')();
      await settle();

      expect(titles(store)).toEqual(['Inbox', 'Buy milk']);
      expect(storedContents()).toEqual([]);
    });

    test('retries when the capture templates change', async () => {
      mockNativeApp();
      const store = createStoreWith({ templates: [] });
      storeCaptures('Buy milk');

      listenForPendingCaptures(store);
      await settle();
      expect(titles(store)).toEqual(['Inbox']);

      store.dispatch({
        type: 'RESTORE_CAPTURE_SETTINGS',
        newSettings: { captureTemplates: JSON.stringify([inboxTemplate.toJS()]) },
      });
      await settle();

      expect(titles(store)).toEqual(['Inbox', 'Buy milk']);
    });

    test('captures when the plugin reports a new capture', async () => {
      mockNativeApp();
      const store = createStoreWith();

      listenForPendingCaptures(store);
      await settle();
      expect(titles(store)).toEqual(['Inbox']);

      storeCaptures('Later');
      const [eventName, onNewCapture] = mockPlugin.addListener.mock.calls[0];
      expect(eventName).toEqual('pendingCapture');
      onNewCapture();
      await settle();

      expect(titles(store)).toEqual(['Inbox', 'Later']);
    });

    test('does nothing in the browser', async () => {
      storeCaptures('Buy milk');
      const store = createStoreWith();

      listenForPendingCaptures(store);
      await settle();

      expect(titles(store)).toEqual(['Inbox']);
      expect(App.addListener).not.toHaveBeenCalled();
      expect(storedContents()).toEqual(['Buy milk']);
    });
  });
});
