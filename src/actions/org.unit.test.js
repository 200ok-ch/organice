import { Map, Set, fromJS } from 'immutable';
import { applyMiddleware, createStore } from 'redux';
import thunk from 'redux-thunk';

import rootReducer from '../reducers';
import { parseOrg } from '../lib/parse_org';
import { readInitialState } from '../util/settings_persister';
import { STATIC_FILE_PREFIX, archiveFilePreamble } from '../lib/org_utils';
import { removeNativeCapture } from '../lib/native_captures';
import {
  captureFromNative,
  insertCaptureFromHeader,
  insertPendingCapture,
  selectHeaderWithRawTitle,
  setPendingCapture,
  sync,
  updateHeaderTitle,
} from './org';
import { archiveHeader, downloadFile } from './sync_backend';

jest.mock('../lib/native_captures', () => ({ removeNativeCapture: jest.fn() }));

// Sync first checks for an unsynced local copy (asynchronously) before
// fetching the file.
const flushPromises = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('org actions', () => {
  describe('sync', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('syncs the dirty file instead of falling back to the currently viewed file', async () => {
      jest.useFakeTimers();

      const client = {
        getFileContentsAndMetadata: jest.fn(() => new Promise(() => {})),
      };
      const state = {
        base: Map({
          online: true,
          isLoading: Set(),
        }),
        syncBackend: Map({ client }),
        org: {
          present: Map({
            path: '/a.org',
            files: Map({
              '/a.org': Map({ isDirty: false }),
              '/b.org': Map({ isDirty: true }),
            }),
          }),
        },
      };
      const dispatch = (action) => {
        if (typeof action === 'function') {
          action(dispatch, () => state);
        }
      };

      dispatch(sync({ successMessage: 'Item captured' }));
      await flushPromises();

      expect(client.getFileContentsAndMetadata).toHaveBeenCalledWith('/b.org');
      expect(client.getFileContentsAndMetadata).not.toHaveBeenCalledWith('/a.org');
    });
  });

  describe('editing while a push is in progress', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('keeps the file unsynced and pushes the edits afterwards', async () => {
      jest.useFakeTimers();

      let finishPush;
      const client = {
        getFileContentsAndMetadata: jest.fn(() =>
          Promise.resolve({ contents: '* Main\n', lastModifiedAt: '2020-01-01T00:00:00.000Z' })
        ),
        updateFile: jest.fn(
          () =>
            new Promise((resolve) => {
              finishPush = resolve;
            })
        ),
      };
      const state = readInitialState();
      state.base = state.base.set('online', true);
      state.syncBackend = state.syncBackend.set('client', client);
      state.org.present = state.org.present.set('path', '/a.org').set(
        'files',
        Map({
          '/a.org': parseOrg('* Main\n')
            .set('isDirty', true)
            .set('lastSyncAt', new Date('2026-01-01T00:00:00.000Z')),
        })
      );
      const store = createStore(rootReducer, state, applyMiddleware(thunk));

      store.dispatch(sync({ path: '/a.org' }));
      await flushPromises();
      expect(client.updateFile).toHaveBeenCalledTimes(1);

      // Edit while the push is in progress, then let the push succeed.
      const headerId = store.getState().org.present.getIn(['files', '/a.org', 'headers', 0, 'id']);
      store.dispatch(updateHeaderTitle(headerId, 'Edited during push'));
      finishPush();
      await flushPromises();

      expect(store.getState().org.present.getIn(['files', '/a.org', 'isDirty'])).toBe(true);

      // The edits are pushed with the next sync.
      jest.advanceTimersByTime(3500);
      await flushPromises();
      expect(client.updateFile).toHaveBeenCalledTimes(2);
      expect(client.updateFile).toHaveBeenLastCalledWith(
        '/a.org',
        expect.stringContaining('Edited during push')
      );
    });
  });

  describe('insertPendingCapture', () => {
    it('inserts into the template target file even when another file is open', () => {
      const state = readInitialState();
      const template = fromJS({
        description: 'Inbox',
        headerPaths: ['Inbox'],
        iconName: 'inbox',
        id: 'capture-to-b',
        isAvailableInAllOrgFiles: false,
        letter: '',
        file: '/b.org',
        orgFilesWhereAvailable: ['/a.org'],
        shouldPrepend: false,
        template: '* TODO %?',
      });

      state.base = state.base.set('online', false);
      state.org.present = state.org.present
        .set('path', '/a.org')
        .set(
          'pendingCapture',
          Map({
            capturePath: '/a.org',
            captureTemplateName: 'Inbox',
            captureContent: 'Captured in B',
            customCaptureVariables: Map(),
          })
        )
        .set(
          'files',
          Map({
            '/a.org': parseOrg('* Main\n'),
            '/b.org': parseOrg('* Inbox\n'),
          })
        );
      state.capture = state.capture.set(
        'captureTemplates',
        state.capture.get('captureTemplates').push(template)
      );

      const store = createStore(rootReducer, state, applyMiddleware(thunk));

      store.dispatch(insertPendingCapture());

      const titlesInA = store
        .getState()
        .org.present.getIn(['files', '/a.org', 'headers'])
        .map((header) => header.getIn(['titleLine', 'rawTitle']))
        .toJS();
      const titlesInB = store
        .getState()
        .org.present.getIn(['files', '/b.org', 'headers'])
        .map((header) => header.getIn(['titleLine', 'rawTitle']))
        .toJS();

      expect(titlesInA).toEqual(['Main']);
      expect(titlesInB).toEqual(['Inbox', 'Captured in B']);
    });
  });

  describe('captures from the iOS app', () => {
    const inboxTemplate = (file, overrides = {}) =>
      fromJS({
        description: 'Inbox',
        headerPaths: ['Inbox'],
        iconName: 'inbox',
        id: 'inbox',
        isAvailableInAllOrgFiles: true,
        letter: '',
        file,
        orgFilesWhereAvailable: [],
        shouldPrepend: false,
        template: '* TODO %?',
        ...overrides,
      });

    const createStoreWith = ({
      template,
      isAuthenticated = true,
      path = '/open.org',
      files = Map(),
      client = null,
    }) => {
      const state = readInitialState();
      state.base = state.base.set('online', false);
      state.syncBackend = state.syncBackend
        .set('isAuthenticated', isAuthenticated)
        .set('client', client);
      state.org.present = state.org.present.set('path', path).set('files', files);
      if (template) {
        state.capture = state.capture.set(
          'captureTemplates',
          state.capture.get('captureTemplates').push(template)
        );
      }
      return createStore(rootReducer, state, applyMiddleware(thunk));
    };

    const capture = { id: 'capture-1', content: 'Buy milk', template: 'Inbox' };
    const pendingCapture = (store) => store.getState().org.present.get('pendingCapture');
    const loadingMessage = (store) => store.getState().base.get('loadingMessage');
    const titlesIn = (store, path) =>
      store
        .getState()
        .org.present.getIn(['files', path, 'headers'])
        .map((header) => header.getIn(['titleLine', 'rawTitle']))
        .toJS();

    beforeEach(() => {
      jest.useFakeTimers();
      removeNativeCapture.mockClear();
    });
    afterEach(() => jest.useRealTimers());

    describe('captureFromNative', () => {
      it('captures into the target file of the template', () => {
        const store = createStoreWith({ template: inboxTemplate('/inbox.org') });

        const failure = store.dispatch(captureFromNative({ ...capture, template: ' Inbox ' }));

        expect(failure).toBeNull();
        expect(pendingCapture(store).toJS()).toEqual({
          capturePath: '/inbox.org',
          captureTemplateName: ' Inbox ',
          captureContent: 'Buy milk',
          customCaptureVariables: {},
          nativeCaptureId: 'capture-1',
        });
      });

      it('captures into the open file when the template has no target file', () => {
        const store = createStoreWith({ template: inboxTemplate('') });

        store.dispatch(captureFromNative(capture));

        expect(pendingCapture(store).get('capturePath')).toEqual('/open.org');
      });

      it.each([
        ['no file is open', null],
        ['the sample is open', `${STATIC_FILE_PREFIX}sample`],
      ])('fails without a target file when %s', (_, path) => {
        const store = createStoreWith({ template: inboxTemplate(''), path });

        const failure = store.dispatch(captureFromNative(capture));

        expect(pendingCapture(store)).toBeFalsy();
        expect(failure).toEqual(
          'Could not capture "Buy milk": the "Inbox" capture template has no target file. Set one in the template. organice tries again the next time it is opened.'
        );
      });

      it('fails when the template is not available in its target file', () => {
        const store = createStoreWith({
          template: inboxTemplate('/inbox.org', {
            isAvailableInAllOrgFiles: false,
            orgFilesWhereAvailable: ['/other.org'],
          }),
        });

        const failure = store.dispatch(captureFromNative(capture));

        expect(pendingCapture(store)).toBeFalsy();
        expect(failure).toContain('"Buy milk"');
        expect(failure).toContain('not available in /inbox.org');
      });

      it('fails when the template does not exist', () => {
        const store = createStoreWith({ template: inboxTemplate('/inbox.org') });

        const failure = store.dispatch(captureFromNative({ ...capture, template: 'Groceries' }));

        expect(pendingCapture(store)).toBeFalsy();
        expect(failure).toContain('"Buy milk"');
        expect(failure).toContain('no capture template named "Groceries"');
      });

      it('asks to sign in first', () => {
        const store = createStoreWith({
          template: inboxTemplate('/inbox.org'),
          isAuthenticated: false,
        });

        const failure = store.dispatch(captureFromNative(capture));

        expect(pendingCapture(store)).toBeFalsy();
        expect(failure).toEqual(
          'Could not capture "Buy milk": sign in first. organice tries again the next time it is opened.'
        );
      });
    });

    describe('insertPendingCapture', () => {
      it('removes the stored capture once it is inserted', () => {
        const store = createStoreWith({
          template: inboxTemplate('/inbox.org'),
          path: '/inbox.org',
          files: Map({ '/inbox.org': parseOrg('* Inbox\n') }),
        });
        store.dispatch(captureFromNative(capture));

        store.dispatch(insertPendingCapture());

        expect(titlesIn(store, '/inbox.org')).toEqual(['Inbox', 'Buy milk']);
        expect(removeNativeCapture).toHaveBeenCalledWith('capture-1');
      });

      it('keeps the stored capture when the header path does not exist', () => {
        const store = createStoreWith({
          template: inboxTemplate('/inbox.org'),
          path: '/inbox.org',
          files: Map({ '/inbox.org': parseOrg('* Other\n') }),
        });
        store.dispatch(captureFromNative(capture));

        store.dispatch(insertPendingCapture());

        expect(titlesIn(store, '/inbox.org')).toEqual(['Other']);
        expect(removeNativeCapture).not.toHaveBeenCalled();
        expect(loadingMessage(store)).toContain('"Buy milk"');
        expect(loadingMessage(store)).toContain('header path');
      });
    });

    describe('when the target file cannot be downloaded', () => {
      const failingClient = () => ({
        getFileContents: jest.fn(() => Promise.reject(new Error('Not found'))),
      });

      it('gives up the capture, which stays stored', async () => {
        const store = createStoreWith({
          template: inboxTemplate('/inbox.org'),
          client: failingClient(),
        });
        store.dispatch(captureFromNative(capture));

        store.dispatch(downloadFile('/inbox.org'));
        await flushPromises();

        expect(pendingCapture(store)).toBeNull();
        expect(removeNativeCapture).not.toHaveBeenCalled();
        expect(loadingMessage(store)).toContain('"Buy milk"');
        expect(loadingMessage(store)).toContain('/inbox.org could not be loaded');
      });

      it('leaves URL captures alone', async () => {
        const store = createStoreWith({
          template: inboxTemplate('/inbox.org'),
          client: failingClient(),
        });
        const urlCapture = Map({
          capturePath: '/inbox.org',
          captureTemplateName: 'Inbox',
          captureContent: 'From a URL',
          customCaptureVariables: Map(),
        });
        store.dispatch(setPendingCapture(urlCapture));

        store.dispatch(downloadFile('/inbox.org'));
        await flushPromises();

        expect(pendingCapture(store)).toBe(urlCapture);
      });
    });
  });

  describe('insertCaptureFromHeader', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('syncs the template target file after capturing from the editor', async () => {
      jest.useFakeTimers();

      const state = readInitialState();
      const client = {
        getFileContentsAndMetadata: jest.fn(() => new Promise(() => {})),
      };
      const template = fromJS({
        description: 'Capture to target',
        headerPaths: [],
        iconName: 'inbox',
        id: 'editor-capture-to-target',
        isAvailableInAllOrgFiles: true,
        letter: '',
        file: '/target.org',
        orgFilesWhereAvailable: [],
        shouldPrepend: false,
        template: '* TODO %?',
      });
      const header = parseOrg('* TODO Captured from editor\n').get('headers').first();

      state.base = state.base.set('online', true);
      state.syncBackend = state.syncBackend.set('client', client);
      state.org.present = state.org.present.set('path', '/a.org').set(
        'files',
        Map({
          '/a.org': parseOrg('* Main\n'),
          '/target.org': parseOrg('* Target\n'),
        })
      );
      state.capture = state.capture.set(
        'captureTemplates',
        state.capture.get('captureTemplates').push(template)
      );

      const store = createStore(rootReducer, state, applyMiddleware(thunk));

      store.dispatch(insertCaptureFromHeader(template.get('id'), header, false));

      await flushPromises();

      expect(client.getFileContentsAndMetadata).toHaveBeenCalledWith('/target.org');
      expect(client.getFileContentsAndMetadata).not.toHaveBeenCalledWith('/a.org');
    });
  });

  describe('selectHeaderWithRawTitle', () => {
    afterEach(() => jest.useRealTimers());

    const storeWithFile = () => {
      const state = readInitialState();
      state.org.present = state.org.present.setIn(
        ['files', '/todo.org'],
        parseOrg('* TODO First\n* Second :tag:\n** TODO Child\n')
      );
      return createStore(rootReducer, state, applyMiddleware(thunk));
    };

    it('opens the file and selects the header with the raw title', () => {
      jest.useFakeTimers();
      const store = storeWithFile();
      const child = store
        .getState()
        .org.present.getIn(['files', '/todo.org', 'headers'])
        .find((header) => header.getIn(['titleLine', 'rawTitle']) === 'Child');

      store.dispatch(selectHeaderWithRawTitle('/todo.org', 'Child'));
      jest.runAllTimers();

      const org = store.getState().org.present;
      expect(org.get('path')).toEqual('/todo.org');
      expect(org.getIn(['files', '/todo.org', 'selectedHeaderId'])).toEqual(child.get('id'));
    });

    it('only opens the file when the header is gone', () => {
      jest.useFakeTimers();
      const store = storeWithFile();

      store.dispatch(selectHeaderWithRawTitle('/todo.org', 'Renamed'));
      jest.runAllTimers();

      const org = store.getState().org.present;
      expect(org.get('path')).toEqual('/todo.org');
      expect(org.getIn(['files', '/todo.org', 'selectedHeaderId'])).toBeUndefined();
    });

    it('opens a file that is not loaded yet', () => {
      const store = storeWithFile();
      store.dispatch(selectHeaderWithRawTitle('/other.org', 'First'));
      expect(store.getState().org.present.get('path')).toEqual('/other.org');
    });
  });

  describe('archiveHeader', () => {
    const path = '/todo.org';
    const archivePath = '/todo.org_archive';

    const createStoreWith = ({ client = {}, files = {}, openPath = path }) => {
      const state = readInitialState();
      state.base = state.base.set('online', true);
      state.syncBackend = state.syncBackend.set('isAuthenticated', true).set('client', client);
      state.org.present = state.org.present
        .set('path', openPath)
        .set(
          'files',
          Map(Object.entries(files).map(([filePath, contents]) => [filePath, parseOrg(contents)]))
        );
      return createStore(rootReducer, state, applyMiddleware(thunk));
    };

    const titlesIn = (store, filePath) =>
      store
        .getState()
        .org.present.getIn(['files', filePath, 'headers'])
        .map((header) => header.getIn(['titleLine', 'rawTitle']))
        .toJS();
    const headerId = (store, title, filePath = path) =>
      store
        .getState()
        .org.present.getIn(['files', filePath, 'headers'])
        .find((header) => header.getIn(['titleLine', 'rawTitle']) === title)
        .get('id');
    const loadingMessage = (store) => store.getState().base.get('loadingMessage');

    beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it('archives into a loaded archive file without asking the sync back-end', async () => {
      const client = { getFileContents: jest.fn(), createFile: jest.fn() };
      const store = createStoreWith({
        client,
        files: { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
      });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(true);
      expect(titlesIn(store, path)).toEqual(['B']);
      expect(titlesIn(store, archivePath)).toEqual(['Old', 'A']);
      expect(client.getFileContents).not.toHaveBeenCalled();
      expect(client.createFile).not.toHaveBeenCalled();
      expect(loadingMessage(store)).toEqual(`Archived to ${archivePath}`);
    });

    it('does not offer to undo archiving', async () => {
      const store = createStoreWith({ files: { [path]: '* A\n* B\n', [archivePath]: '' } });
      // The first undoable action only starts the history.
      store.dispatch(updateHeaderTitle(headerId(store, 'B'), 'C'));
      store.dispatch(updateHeaderTitle(headerId(store, 'C'), 'D'));
      expect(store.getState().org.past.length).toBeGreaterThan(0);

      await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(store.getState().org.past).toEqual([]);
    });

    it('loads an archive file that exists, without opening it', async () => {
      const client = {
        getFileContents: jest.fn(() => Promise.resolve('* Old\n')),
        createFile: jest.fn(),
      };
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(true);
      expect(client.getFileContents).toHaveBeenCalledWith(archivePath);
      expect(client.createFile).not.toHaveBeenCalled();
      expect(titlesIn(store, path)).toEqual(['B']);
      expect(titlesIn(store, archivePath)).toEqual(['Old', 'A']);
      expect(store.getState().org.present.get('path')).toEqual(path);
      expect(store.getState().org.present.getIn(['files', archivePath, 'isDirty'])).toBe(true);
    });

    it('creates the archive file when the sync back-end says that it does not exist', async () => {
      const client = {
        getFileContents: jest.fn(() => Promise.reject(undefined)),
        createFile: jest.fn(() => Promise.resolve()),
      };
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(true);
      expect(client.createFile).toHaveBeenCalledWith(archivePath, archiveFilePreamble(path));
      expect(titlesIn(store, path)).toEqual(['B']);
      expect(titlesIn(store, archivePath)).toEqual(['A']);
      expect(
        store.getState().org.present.getIn(['files', archivePath, 'linesBeforeHeadings']).toJS()
      ).toEqual(['#    -*- mode: org -*-', '', '', `Archived entries from file ${path}`, '', '']);
    });

    it('leaves the header where it is when the archive file cannot be loaded', async () => {
      const client = {
        getFileContents: jest.fn(() => Promise.reject(new Error('Network Error'))),
        createFile: jest.fn(() => Promise.resolve()),
      };
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(false);
      expect(client.createFile).not.toHaveBeenCalled();
      expect(titlesIn(store, path)).toEqual(['A', 'B']);
      expect(store.getState().org.present.hasIn(['files', archivePath])).toBe(false);
      expect(store.getState().org.present.getIn(['files', path, 'isDirty'])).toBeFalsy();
      expect(loadingMessage(store)).toEqual(
        `Not archived. Could not load ${archivePath}: Error: Network Error`
      );
    });

    it('leaves the header where it is when the archive file cannot be created', async () => {
      const client = {
        getFileContents: jest.fn(() => Promise.reject(undefined)),
        createFile: jest.fn(() => Promise.reject(new Error('Forbidden'))),
      };
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(false);
      expect(titlesIn(store, path)).toEqual(['A', 'B']);
      expect(store.getState().org.present.hasIn(['files', archivePath])).toBe(false);
      expect(loadingMessage(store)).toEqual(
        `Not archived. Could not create ${archivePath}: Error: Forbidden`
      );
    });

    it('loads the archive file once when archiving again while it loads', async () => {
      let finishLoading;
      const client = {
        getFileContents: jest.fn(
          () =>
            new Promise((resolve) => {
              finishLoading = resolve;
            })
        ),
        createFile: jest.fn(),
      };
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n* C\n' } });

      const first = store.dispatch(archiveHeader(path, headerId(store, 'A')));
      const second = store.dispatch(archiveHeader(path, headerId(store, 'B')));
      await flushPromises();
      finishLoading('* Old\n');

      expect(await Promise.all([first, second])).toEqual([true, true]);
      expect(client.getFileContents).toHaveBeenCalledTimes(1);
      expect(titlesIn(store, path)).toEqual(['C']);
      expect(titlesIn(store, archivePath)).toEqual(['Old', 'A', 'B']);
    });

    it('does nothing when the header is gone once the archive file is loaded', async () => {
      const store = createStoreWith({ files: { [path]: '* A\n', [archivePath]: '' } });

      const archived = await store.dispatch(archiveHeader(path, 'gone'));

      expect(archived).toBe(false);
      expect(titlesIn(store, path)).toEqual(['A']);
      expect(titlesIn(store, archivePath)).toEqual([]);
    });

    it('archives a static file into an archive file in memory', async () => {
      const samplePath = STATIC_FILE_PREFIX + 'sample';
      const client = { getFileContents: jest.fn(), createFile: jest.fn() };
      const store = createStoreWith({
        client,
        files: { [samplePath]: '* A\n* B\n' },
        openPath: samplePath,
      });

      const archived = await store.dispatch(
        archiveHeader(samplePath, headerId(store, 'A', samplePath))
      );

      expect(archived).toBe(true);
      expect(titlesIn(store, samplePath)).toEqual(['B']);
      expect(titlesIn(store, samplePath + '_archive')).toEqual(['A']);
      expect(client.getFileContents).not.toHaveBeenCalled();
      expect(client.createFile).not.toHaveBeenCalled();
    });
  });
});
