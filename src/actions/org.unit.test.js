import { Map, Set, fromJS } from 'immutable';
import { applyMiddleware, createStore } from 'redux';
import thunk from 'redux-thunk';
import { ActionCreators, newHistory } from 'redux-undo';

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
import * as orgActions from './org';
import { removeHeader, setLastSyncAt } from './org';
import liveSync from '../middleware/live_sync';
import { exportOrg } from '../lib/export_org';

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

  describe('sync while the file is loading', () => {
    afterEach(() => jest.useRealTimers());

    it('forces the push of that file only, not of other unsynced files', async () => {
      jest.useFakeTimers();
      const client = { getFileContentsAndMetadata: jest.fn(() => new Promise(() => {})) };
      const state = {
        base: Map({ online: true, isLoading: Set(['/loading.org']) }),
        syncBackend: Map({ client }),
        org: {
          present: Map({
            path: '/loading.org',
            files: Map({
              '/loading.org': Map({ isDirty: true }),
              '/stale.org': Map({ isDirty: true }),
            }),
          }),
        },
      };
      const dispatch = (action) => {
        if (typeof action === 'function') {
          action(dispatch, () => state);
        }
      };

      dispatch(sync({ path: '/loading.org' }));
      await flushPromises();

      expect(client.getFileContentsAndMetadata).not.toHaveBeenCalledWith('/stale.org');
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
    // Debounced syncs, debounced saves and archive actions are kept per
    // path across tests, so every test uses paths of its own.
    let testNumber = 0;
    let path;
    let archivePath;
    beforeEach(() => {
      testNumber += 1;
      path = `/archive-${testNumber}/todo.org`;
      archivePath = `${path}_archive`;
    });
    const lastSyncAt = new Date('2026-06-01T00:00:00.000Z');
    const beforeLastSync = '2026-01-01T00:00:00.000Z';
    const afterLastSync = '2026-07-01T00:00:00.000Z';

    // An in-memory sync back-end. `modifiedAt` is the time of the last
    // remote change of each file; like a real back-end, every write sets
    // it to the current time. `holdUpdateOf` keeps the first push of a
    // file pending until `release()` is called. `holdNextPushOf(path)`
    // keeps the next push of `path` pending until the function it
    // returns is called; with `arrived`, the file is written at once and
    // only the answer is held.
    const createBackend = (
      remote,
      { modifiedAt = {}, failUpdateOf = null, holdUpdateOf = null } = {}
    ) => {
      const missing = (filePath) => !(filePath in remote);
      const writeRemote = (filePath, contents) => {
        remote[filePath] = contents;
        modifiedAt[filePath] = new Date().toISOString();
      };
      const backend = {
        remote,
        // Another client writes `filePath`.
        changeElsewhere: writeRemote,
        // Contents of both remote files after every push
        snapshots: [],
        release: () => {},
        holdNextPushOf: (filePath, { arrived = false } = {}) => {
          const held = { arrived, release: null };
          backend.heldPushes[filePath] = held;
          return () => held.release();
        },
        heldPushes: {},
        getFileContents: jest.fn((filePath) =>
          missing(filePath) ? Promise.reject(undefined) : Promise.resolve(remote[filePath])
        ),
        getFileContentsAndMetadata: jest.fn((filePath) =>
          missing(filePath)
            ? Promise.reject(undefined)
            : Promise.resolve({
                contents: remote[filePath],
                lastModifiedAt: modifiedAt[filePath] || beforeLastSync,
              })
        ),
        updateFile: jest.fn((filePath, contents) => {
          if (filePath === failUpdateOf) {
            return Promise.reject(new Error('Insufficient Storage'));
          }
          const write = () => {
            writeRemote(filePath, contents);
            backend.snapshots.push({ [path]: remote[path], [archivePath]: remote[archivePath] });
          };
          const held = backend.heldPushes[filePath];
          if (held) {
            delete backend.heldPushes[filePath];
            if (held.arrived) {
              write();
            }
            return new Promise((resolve) => {
              held.release = () => {
                if (!held.arrived) {
                  write();
                }
                resolve();
              };
            });
          }
          // Only the first push is held
          if (filePath === holdUpdateOf && !backend.held) {
            backend.held = true;
            return new Promise((resolve) => {
              backend.release = () => {
                write();
                resolve();
              };
            });
          }
          write();
          return Promise.resolve();
        }),
        createFile: jest.fn((filePath, contents) => {
          writeRemote(filePath, contents);
          return Promise.resolve();
        }),
      };
      return backend;
    };

    // `files` are the loaded files: their contents, or `{ contents, isDirty }`.
    const createStoreWith = ({
      client = createBackend({}),
      files = {},
      online = true,
      withLiveSync = false,
    }) => {
      const state = readInitialState();
      state.base = state.base.set('online', online).set('shouldLiveSync', withLiveSync);
      state.syncBackend = state.syncBackend.set('isAuthenticated', true).set('client', client);
      state.org.present = state.org.present.set('path', path).set(
        'files',
        Map(
          Object.entries(files).map(([filePath, file]) => {
            const { contents, isDirty = false } =
              typeof file === 'string' ? { contents: file } : file;
            return [
              filePath,
              parseOrg(contents).set('isDirty', isDirty).set('lastSyncAt', lastSyncAt),
            ];
          })
        )
      );
      // A history that starts with this state, as after loading the files
      state.org = newHistory([], state.org.present, []);
      const middleware = withLiveSync ? [thunk, liveSync] : [thunk];
      return createStore(rootReducer, state, applyMiddleware(...middleware));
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
    const isDirty = (store, filePath) =>
      store.getState().org.present.getIn(['files', filePath, 'isDirty']);
    const loadingMessage = (store) => store.getState().base.get('loadingMessage');
    const pushedPaths = (client) => client.updateFile.mock.calls.map(([filePath]) => filePath);
    const activePopup = (store) => store.getState().base.get('activePopup');
    // Whether a remote file has the header with `title`
    const hasRemoteHeader = (contents, title) =>
      new RegExp(`^\\*+ ${title}$`, 'm').test(contents || '');

    // With fake timers: runs promises and timers (debounced syncs) for
    // `seconds`.
    const runFor = async (seconds) => {
      for (let i = 0; i < seconds * 4; i++) {
        await flushPromises();
        jest.advanceTimersByTime(250);
      }
      await flushPromises();
    };
    const archivePushStarted = async (client) => {
      for (let i = 0; i < 40 && !pushedPaths(client).includes(archivePath); i++) {
        await runFor(0.25);
      }
      expect(pushedPaths(client)).toContain(archivePath);
    };
    const neverLost = (client, title) =>
      client.snapshots.every(
        (remote) =>
          hasRemoteHeader(remote[path], title) || hasRemoteHeader(remote[archivePath], title)
      );
    const fileText = (store, filePath) =>
      exportOrg({
        headers: store.getState().org.present.getIn(['files', filePath, 'headers']),
        linesBeforeHeadings: store
          .getState()
          .org.present.getIn(['files', filePath, 'linesBeforeHeadings']),
        dontIndent: store.getState().base.get('shouldNotIndentOnExport'),
      });

    beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
    afterEach(() => jest.restoreAllMocks());

    it('archives into the remote archive file, not into an outdated local copy', async () => {
      const client = createBackend(
        { [path]: '* A\n* B\n', [archivePath]: '* Old\n* Archived in Emacs\n' },
        { modifiedAt: { [archivePath]: afterLastSync } }
      );
      const store = createStoreWith({
        client,
        files: { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
      });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(true);
      expect(titlesIn(store, archivePath)).toEqual(['Old', 'Archived in Emacs', 'A']);
      expect(client.remote[archivePath]).toMatch(/^\* Old\n\* Archived in Emacs\n\n\* A\n/);
      expect(loadingMessage(store)).toEqual(`Archived to ${archivePath}`);
    });

    it('pushes the archive file, then moves the header and leaves the source to sync', async () => {
      const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(true);
      expect(pushedPaths(client)).toEqual([archivePath]);
      expect(titlesIn(store, path)).toEqual(['B']);
      expect(titlesIn(store, archivePath)).toEqual(['Old', 'A']);
      // The store has exactly what was pushed
      expect(
        exportOrg({
          headers: store.getState().org.present.getIn(['files', archivePath, 'headers']),
          linesBeforeHeadings: store
            .getState()
            .org.present.getIn(['files', archivePath, 'linesBeforeHeadings']),
          dontIndent: store.getState().base.get('shouldNotIndentOnExport'),
        })
      ).toEqual(client.remote[archivePath]);
      expect(isDirty(store, archivePath)).toBe(false);
      expect(isDirty(store, path)).toBe(true);
    });

    it('pushes the unsynced changes of the archive file first', async () => {
      const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
      const store = createStoreWith({
        client,
        files: { [path]: '* A\n* B\n', [archivePath]: { contents: '* Edited\n', isDirty: true } },
      });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(true);
      expect(pushedPaths(client)).toEqual([archivePath, archivePath]);
      expect(client.updateFile.mock.calls[0][1]).toEqual('* Edited\n');
      expect(client.remote[archivePath]).toMatch(/^\* Edited\n\n\* A\n/);
    });

    it('does not archive when the archive file has unsynced changes and changed remotely', async () => {
      const client = createBackend(
        { [path]: '* A\n* B\n', [archivePath]: '* Archived in Emacs\n' },
        { modifiedAt: { [archivePath]: afterLastSync } }
      );
      const store = createStoreWith({
        client,
        files: { [path]: '* A\n* B\n', [archivePath]: { contents: '* Edited\n', isDirty: true } },
      });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(false);
      expect(client.updateFile).not.toHaveBeenCalled();
      expect(titlesIn(store, path)).toEqual(['A', 'B']);
      expect(titlesIn(store, archivePath)).toEqual(['Edited']);
      expect(loadingMessage(store)).toEqual(
        `Not archived. Unsynced changes of ${archivePath} could not be pushed: ` +
          `${archivePath} was changed elsewhere. Open ${archivePath} and sync it.`
      );
    });

    it('does not archive while offline, also with a local copy of the archive file', async () => {
      const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
      const store = createStoreWith({
        client,
        online: false,
        files: { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
      });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(false);
      expect(client.getFileContents).not.toHaveBeenCalled();
      expect(client.updateFile).not.toHaveBeenCalled();
      expect(titlesIn(store, path)).toEqual(['A', 'B']);
      expect(titlesIn(store, archivePath)).toEqual(['Old']);
      expect(loadingMessage(store)).toEqual('Not archived. Archiving needs a connection.');
    });

    it('moves nothing when the archive file cannot be pushed', async () => {
      const client = createBackend(
        { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
        { failUpdateOf: archivePath }
      );
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(false);
      expect(client.remote[archivePath]).toEqual('* Old\n');
      expect(titlesIn(store, path)).toEqual(['A', 'B']);
      expect(titlesIn(store, archivePath)).toEqual(['Old']);
      expect(isDirty(store, path)).toBe(false);
      expect(isDirty(store, archivePath)).toBe(false);
      expect(loadingMessage(store)).toEqual(
        `Not archived. Could not save ${archivePath}: Error: Insufficient Storage.`
      );
    });

    it('lets other syncs of the archive file run again when archiving fails or throws', async () => {
      const client = createBackend(
        { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
        { failUpdateOf: archivePath }
      );
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });
      const isLoading = () => store.getState().base.get('isLoading').toJS();

      expect(await store.dispatch(archiveHeader(path, headerId(store, 'A')))).toBe(false);
      expect(isLoading()).toEqual([]);

      jest.spyOn(orgActions, 'restoreUnsyncedLocalCopy').mockImplementationOnce(() => {
        throw new Error('Unexpected');
      });
      expect(await store.dispatch(archiveHeader(path, headerId(store, 'A')))).toBe(false);
      expect(isLoading()).toEqual([]);
    });

    it('loads an archive file that exists, without opening it', async () => {
      const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(true);
      expect(client.createFile).not.toHaveBeenCalledWith(archivePath, expect.anything());
      expect(titlesIn(store, path)).toEqual(['B']);
      expect(titlesIn(store, archivePath)).toEqual(['Old', 'A']);
      expect(store.getState().org.present.get('path')).toEqual(path);
    });

    it('creates the archive file when the sync back-end says that it does not exist', async () => {
      const client = createBackend({ [path]: '* A\n* B\n' });
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(true);
      expect(client.createFile).toHaveBeenCalledWith(archivePath, archiveFilePreamble(path));
      expect(titlesIn(store, path)).toEqual(['B']);
      expect(titlesIn(store, archivePath)).toEqual(['A']);
      expect(client.remote[archivePath]).toMatch(
        new RegExp(
          `^#    -\\*- mode: org -\\*-\n\n\nArchived entries from file ${path}\n\n\n\\* A\n`
        )
      );
    });

    it('leaves the header where it is when the archive file cannot be loaded', async () => {
      const client = createBackend({ [path]: '* A\n* B\n' });
      client.getFileContents.mockImplementation(() => Promise.reject(new Error('Network Error')));
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(false);
      expect(client.createFile).not.toHaveBeenCalled();
      expect(titlesIn(store, path)).toEqual(['A', 'B']);
      expect(store.getState().org.present.hasIn(['files', archivePath])).toBe(false);
      expect(isDirty(store, path)).toBe(false);
      expect(loadingMessage(store)).toEqual(
        `Not archived. Could not load ${archivePath}: Error: Network Error`
      );
    });

    it('leaves the header where it is when the archive file cannot be created', async () => {
      const client = createBackend({ [path]: '* A\n* B\n' });
      client.createFile.mockImplementation(() => Promise.reject(new Error('Forbidden')));
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });

      const archived = await store.dispatch(archiveHeader(path, headerId(store, 'A')));

      expect(archived).toBe(false);
      expect(titlesIn(store, path)).toEqual(['A', 'B']);
      expect(store.getState().org.present.hasIn(['files', archivePath])).toBe(false);
      expect(loadingMessage(store)).toEqual(
        `Not archived. Could not create ${archivePath}: Error: Forbidden`
      );
    });

    it('archives one header after the other when archiving again meanwhile', async () => {
      const client = createBackend({ [path]: '* A\n* B\n* C\n', [archivePath]: '* Old\n' });
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n* C\n' } });

      const first = store.dispatch(archiveHeader(path, headerId(store, 'A')));
      const second = store.dispatch(archiveHeader(path, headerId(store, 'B')));

      expect(await Promise.all([first, second])).toEqual([true, true]);
      expect(titlesIn(store, path)).toEqual(['C']);
      expect(titlesIn(store, archivePath)).toEqual(['Old', 'A', 'B']);
      expect(client.remote[archivePath]).toMatch(/^\* Old\n\n\* A\n[^]*\n\n\* B\n/);
    });

    it('still archives when the archiving before it failed unexpectedly', async () => {
      const client = createBackend({ [path]: '* A\n* B\n* C\n', [archivePath]: '* Old\n' });
      const store = createStoreWith({ client, files: { [path]: '* A\n* B\n* C\n' } });
      jest.spyOn(orgActions, 'restoreUnsyncedLocalCopy').mockImplementationOnce(() => {
        throw new Error('Unexpected');
      });

      const first = store.dispatch(archiveHeader(path, headerId(store, 'A')));
      const second = store.dispatch(archiveHeader(path, headerId(store, 'B')));

      expect(await Promise.all([first, second])).toEqual([false, true]);
      expect(titlesIn(store, path)).toEqual(['A', 'C']);
      expect(titlesIn(store, archivePath)).toEqual(['Old', 'B']);
    });

    it('does nothing when the header is gone once the archive file is loaded', async () => {
      const client = createBackend({ [path]: '* A\n', [archivePath]: '' });
      const store = createStoreWith({ client, files: { [path]: '* A\n' } });

      const archived = await store.dispatch(archiveHeader(path, 'gone'));

      expect(archived).toBe(false);
      expect(titlesIn(store, path)).toEqual(['A']);
      expect(client.updateFile).not.toHaveBeenCalled();
      expect(loadingMessage(store)).toEqual('Not archived. The header changed in the meantime.');
    });

    it('archives a static file into an archive file in memory', async () => {
      const samplePath = STATIC_FILE_PREFIX + 'sample';
      const client = createBackend({});
      const store = createStoreWith({ client, files: { [samplePath]: '* A\n* B\n' } });

      const archived = await store.dispatch(
        archiveHeader(samplePath, headerId(store, 'A', samplePath))
      );

      expect(archived).toBe(true);
      expect(titlesIn(store, samplePath)).toEqual(['B']);
      expect(titlesIn(store, samplePath + '_archive')).toEqual(['A']);
      expect(client.getFileContents).not.toHaveBeenCalled();
      expect(client.createFile).not.toHaveBeenCalled();
    });

    // With live sync, other syncs run while the archive file is pushed.
    // The header must never be missing from both remote files.
    describe('with live sync', () => {
      beforeEach(() => jest.useFakeTimers());
      afterEach(() => {
        // Let the debounced syncs of this test expire
        jest.advanceTimersByTime(60000);
        jest.useRealTimers();
      });

      it('syncs the source file only after the archive file is pushed', async () => {
        const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await runFor(10);

        expect(await archiving).toBe(true);
        expect(pushedPaths(client)).toEqual([archivePath, path]);
        expect(client.remote[path]).toEqual('* B\n');
        expect(isDirty(store, path)).toBe(false);
        expect(isDirty(store, archivePath)).toBe(false);
      });

      it('keeps the header on the server when the source is edited during the archive push', async () => {
        const client = createBackend(
          { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
          { holdUpdateOf: archivePath }
        );
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await archivePushStarted(client);
        store.dispatch(updateHeaderTitle(headerId(store, 'B'), 'B2'));
        await runFor(5);
        // Live sync pushed the edit, with the header still in it
        expect(client.remote[path]).toEqual('* A\n* B2\n');
        client.release();
        await runFor(10);

        expect(await archiving).toBe(true);
        expect(neverLost(client, 'A')).toBe(true);
        expect(client.remote[path]).toEqual('* B2\n');
        expect(hasRemoteHeader(client.remote[archivePath], 'A')).toBe(true);
        expect(isDirty(store, path)).toBe(false);
        expect(isDirty(store, archivePath)).toBe(false);
      });

      it('keeps the header on the server when a queued sync fires during the archive push', async () => {
        const client = createBackend(
          { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
          { holdUpdateOf: archivePath }
        );
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });
        // The first edit is pushed at once; the second one queues a
        // debounced sync, which fires during the archive push.
        store.dispatch(updateHeaderTitle(headerId(store, 'B'), 'B1'));
        await runFor(0.5);
        expect(client.remote[path]).toEqual('* A\n* B1\n');
        store.dispatch(updateHeaderTitle(headerId(store, 'B1'), 'B2'));

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await archivePushStarted(client);
        await runFor(5);
        expect(pushedPaths(client)).toEqual([path, archivePath, path]);
        expect(client.remote[path]).toEqual('* A\n* B2\n');
        client.release();
        await runFor(10);

        expect(await archiving).toBe(true);
        expect(neverLost(client, 'A')).toBe(true);
        expect(client.remote[path]).toEqual('* B2\n');
        expect(hasRemoteHeader(client.remote[archivePath], 'A')).toBe(true);
      });

      it('pushes the archive file again when the header is edited during the archive push', async () => {
        const client = createBackend(
          { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
          { holdUpdateOf: archivePath }
        );
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await archivePushStarted(client);
        store.dispatch(updateHeaderTitle(headerId(store, 'A'), 'A2'));
        client.release();
        await runFor(10);

        expect(await archiving).toBe(true);
        expect(neverLost(client, 'A2?')).toBe(true);
        expect(titlesIn(store, archivePath)).toEqual(['Old', 'A2']);
        expect(client.remote[archivePath]).toEqual(fileText(store, archivePath));
        expect(client.remote[path]).toEqual('* B\n');
        expect(isDirty(store, archivePath)).toBe(false);
      });

      it('keeps the pushed archive file when the header is removed during the archive push', async () => {
        const client = createBackend(
          { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
          { holdUpdateOf: archivePath }
        );
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await archivePushStarted(client);
        const shownMessages = [];
        store.subscribe(() => shownMessages.push(loadingMessage(store)));
        store.dispatch(removeHeader(headerId(store, 'A')));
        client.release();
        await runFor(10);

        expect(await archiving).toBe(true);
        expect(titlesIn(store, path)).toEqual(['B']);
        expect(titlesIn(store, archivePath)).toEqual(['Old', 'A']);
        expect(client.remote[archivePath]).toEqual(fileText(store, archivePath));
        expect(isDirty(store, archivePath)).toBe(false);
        expect(shownMessages).toContain(
          `Archived to ${archivePath} as it was: the header changed in ${path} meanwhile.`
        );
      });

      it('keeps the header and the sync time when the archive file is replaced during the archive push', async () => {
        const client = createBackend(
          { [path]: '* A\n* B\n', [archivePath]: '* Old\n* Archived in Emacs\n' },
          { holdUpdateOf: archivePath, modifiedAt: { [archivePath]: afterLastSync } }
        );
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
        });
        const outdatedArchiveFile = store.getState().org.present.getIn(['files', archivePath]);

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await archivePushStarted(client);
        // Another copy of the archive file replaces the refreshed one
        store.dispatch({
          type: 'PARSE_FILE',
          path: archivePath,
          contents: '* Old\n',
        });
        store.dispatch(setLastSyncAt(outdatedArchiveFile.get('lastSyncAt'), archivePath));
        const shownMessages = [];
        store.subscribe(() => shownMessages.push(loadingMessage(store)));
        client.release();
        await runFor(10);

        expect(await archiving).toBe(true);
        // The server keeps what was pushed; the outdated copy is not pushed over it
        expect(pushedPaths(client)).toEqual([archivePath]);
        expect(client.remote[archivePath]).toMatch(/^\* Old\n\* Archived in Emacs\n\n\* A\n/);
        expect(titlesIn(store, path)).toEqual(['A', 'B']);
        expect(titlesIn(store, archivePath)).toEqual(['Old']);
        // The next sync of the archive file sees the change on the server
        expect(store.getState().org.present.getIn(['files', archivePath, 'lastSyncAt'])).toEqual(
          lastSyncAt
        );
        expect(isDirty(store, archivePath)).toBeFalsy();
        expect(shownMessages).toContain(
          `Archived to ${archivePath} on the server, but ${archivePath} changed here meanwhile: the header is also still in ${path}.`
        );
      });

      it('never pushes the source without the header when the archive push fails, also after a restart', async () => {
        const modifiedAt = {};
        const client = createBackend(
          { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
          { failUpdateOf: archivePath, modifiedAt }
        );
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await runFor(10);
        expect(await archiving).toBe(false);

        // Another client changes the archive file, then organice syncs
        // all files, as on startup or with the sync button.
        client.remote[archivePath] = '* Old\n* Archived elsewhere\n';
        modifiedAt[archivePath] = new Date(Date.now() + 60000).toISOString();
        store.dispatch(sync({ forceAction: 'manual' }));
        await runFor(10);

        expect(pushedPaths(client)).not.toContain(path);
        expect(client.remote[path]).toEqual('* A\n* B\n');
        expect(titlesIn(store, path)).toEqual(['A', 'B']);
        expect(titlesIn(store, archivePath)).toEqual(['Old', 'Archived elsewhere']);
        expect(store.getState().base.get('activePopup')).toBeFalsy();
      });
    });

    // Archiving is an ordinary step in the undo history. Undo and redo
    // sync the two files like any other edit.
    describe('undo and redo', () => {
      beforeEach(() => jest.useFakeTimers());
      afterEach(() => {
        // Let the debounced syncs of this test expire
        jest.advanceTimersByTime(60000);
        jest.useRealTimers();
      });

      const undo = (store) => store.dispatch(ActionCreators.undo());
      const redo = (store) => store.dispatch(ActionCreators.redo());
      const past = (store) => store.getState().org.past;
      const headersIn = (orgState, filePath) => orgState.getIn(['files', filePath, 'headers']);
      const titlesOf = (orgState, filePath) =>
        headersIn(orgState, filePath)
          .map((header) => header.getIn(['titleLine', 'rawTitle']))
          .toJS();
      // Archives the header `title` of `path`, and waits for the syncs
      const archive = async (store, title) => {
        const archiving = store.dispatch(archiveHeader(path, headerId(store, title)));
        await runFor(10);
        expect(await archiving).toBe(true);
      };

      it('records archiving as one step after the refreshed archive file', async () => {
        const client = createBackend(
          { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
          { holdUpdateOf: archivePath }
        );
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });
        // Edits before archiving: refreshing the archive file loads it,
        // which starts the history again.
        store.dispatch(updateHeaderTitle(headerId(store, 'B'), 'B1'));
        store.dispatch(updateHeaderTitle(headerId(store, 'B1'), 'B2'));
        expect(past(store)).toHaveLength(2);

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await archivePushStarted(client);
        expect(past(store)).toEqual([]);
        // The archive file that the pushed text is computed from
        const refreshedArchiveHeaders = headersIn(store.getState().org.present, archivePath);
        client.release();
        await runFor(10);

        expect(await archiving).toBe(true);
        expect(past(store)).toHaveLength(1);
        const beforeArchiving = past(store)[0];
        expect(headersIn(beforeArchiving, archivePath)).toBe(refreshedArchiveHeaders);
        expect(titlesOf(beforeArchiving, path)).toEqual(['A', 'B2']);
        expect(titlesOf(beforeArchiving, archivePath)).toEqual(['Old']);
      });

      it('keeps the history when the archive file is only pushed, not loaded', async () => {
        const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n', [archivePath]: { contents: '* Edited\n', isDirty: true } },
        });
        store.dispatch(updateHeaderTitle(headerId(store, 'B'), 'B1'));
        store.dispatch(updateHeaderTitle(headerId(store, 'B1'), 'B2'));
        const stepsBefore = past(store).length;

        await archive(store, 'A');

        expect(past(store)).toHaveLength(stepsBefore + 1);
        undo(store);
        await runFor(10);
        expect(titlesIn(store, path)).toEqual(['A', 'B2']);
        expect(client.remote[archivePath]).toEqual('* Edited\n');
        undo(store);
        await runFor(10);
        expect(titlesIn(store, path)).toEqual(['A', 'B1']);
        expect(activePopup(store)).toBeFalsy();
      });

      it('restores both remote files on undo and archives again on redo', async () => {
        const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });
        await archive(store, 'A');
        const archivedText = client.remote[archivePath];
        expect(client.remote[path]).toEqual('* B\n');

        undo(store);
        await runFor(10);

        expect(titlesIn(store, path)).toEqual(['A', 'B']);
        expect(titlesIn(store, archivePath)).toEqual(['Old']);
        expect(client.remote[path]).toEqual('* A\n* B\n');
        expect(client.remote[archivePath]).toEqual('* Old\n');
        expect(activePopup(store)).toBeFalsy();
        expect(isDirty(store, path)).toBe(false);
        expect(isDirty(store, archivePath)).toBe(false);
        expect(client.updateFile).not.toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ force: true })
        );

        redo(store);
        await runFor(10);

        expect(titlesIn(store, path)).toEqual(['B']);
        expect(titlesIn(store, archivePath)).toEqual(['Old', 'A']);
        expect(client.remote[path]).toEqual('* B\n');
        expect(client.remote[archivePath]).toEqual(archivedText);
        expect(activePopup(store)).toBeFalsy();
        expect(isDirty(store, path)).toBe(false);
        expect(isDirty(store, archivePath)).toBe(false);
      });

      it('restores both remote files on an undo right after archiving', async () => {
        const client = createBackend(
          { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
          { holdUpdateOf: archivePath }
        );
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });
        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await archivePushStarted(client);
        let archived = false;
        archiving.then(() => (archived = true));
        client.release();
        // Without running timers: before live sync has pushed the source
        for (let i = 0; i < 10 && !archived; i++) {
          await flushPromises();
        }
        expect(archived).toBe(true);
        expect(titlesIn(store, path)).toEqual(['B']);

        undo(store);
        await runFor(10);

        expect(titlesIn(store, path)).toEqual(['A', 'B']);
        expect(titlesIn(store, archivePath)).toEqual(['Old']);
        expect(client.remote[path]).toEqual('* A\n* B\n');
        expect(client.remote[archivePath]).toEqual('* Old\n');
        expect(activePopup(store)).toBeFalsy();
        expect(isDirty(store, path)).toBe(false);
        expect(isDirty(store, archivePath)).toBe(false);
      });

      it('asks before undo overwrites an archive file that changed elsewhere', async () => {
        const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });
        await archive(store, 'A');
        const changedElsewhere = `${client.remote[archivePath]}* Archived in Emacs\n`;
        client.changeElsewhere(archivePath, changedElsewhere);

        undo(store);
        await runFor(10);

        expect(activePopup(store).get('type')).toEqual('sync-confirmation');
        expect(activePopup(store).getIn(['data', 'path'])).toEqual(archivePath);
        expect(client.remote[archivePath]).toEqual(changedElsewhere);
        expect(isDirty(store, archivePath)).toBe(true);
        expect(titlesIn(store, archivePath)).toEqual(['Old']);
        // The source has the header again; it is in both remote files now.
        expect(client.remote[path]).toEqual('* A\n* B\n');
      });

      it('undoes archiving with the second undo after an edit', async () => {
        const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });
        await archive(store, 'A');
        store.dispatch(updateHeaderTitle(headerId(store, 'B'), 'B2'));
        await runFor(10);
        expect(client.remote[path]).toEqual('* B2\n');

        undo(store);
        await runFor(10);
        expect(client.remote[path]).toEqual('* B\n');
        expect(titlesIn(store, archivePath)).toEqual(['Old', 'A']);

        undo(store);
        await runFor(10);

        expect(titlesIn(store, path)).toEqual(['A', 'B']);
        expect(titlesIn(store, archivePath)).toEqual(['Old']);
        expect(client.remote[path]).toEqual('* A\n* B\n');
        expect(client.remote[archivePath]).toEqual('* Old\n');
        expect(past(store)).toEqual([]);
        expect(activePopup(store)).toBeFalsy();
      });

      it('undoes only the last of two archive actions', async () => {
        const client = createBackend({ [path]: '* A\n* B\n* C\n', [archivePath]: '* Old\n' });
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n* C\n' },
        });
        await archive(store, 'A');
        await archive(store, 'B');
        expect(past(store)).toHaveLength(1);

        undo(store);
        await runFor(10);

        expect(past(store)).toEqual([]);
        expect(titlesIn(store, path)).toEqual(['B', 'C']);
        expect(titlesIn(store, archivePath)).toEqual(['Old', 'A']);
        expect(client.remote[path]).toEqual('* B\n* C\n');
        expect(hasRemoteHeader(client.remote[archivePath], 'A')).toBe(true);
        expect(hasRemoteHeader(client.remote[archivePath], 'B')).toBe(false);
        expect(activePopup(store)).toBeFalsy();
      });

      it('undoes and redoes archiving the sample in memory', async () => {
        const samplePath = STATIC_FILE_PREFIX + 'sample';
        const sampleArchivePath = samplePath + '_archive';
        const client = createBackend({});
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [samplePath]: '* A\n* B\n' },
        });
        expect(
          await store.dispatch(archiveHeader(samplePath, headerId(store, 'A', samplePath)))
        ).toBe(true);
        await runFor(10);

        undo(store);
        await runFor(10);

        expect(titlesIn(store, samplePath)).toEqual(['A', 'B']);
        expect(titlesIn(store, sampleArchivePath)).toEqual([]);

        redo(store);
        await runFor(10);

        expect(titlesIn(store, samplePath)).toEqual(['B']);
        expect(titlesIn(store, sampleArchivePath)).toEqual(['A']);
        expect(client.getFileContents).not.toHaveBeenCalled();
        expect(client.getFileContentsAndMetadata).not.toHaveBeenCalled();
        expect(client.updateFile).not.toHaveBeenCalled();
        expect(client.createFile).not.toHaveBeenCalled();
      });

      it('undoes every archive action in the sample, whose archive file is not loaded again', async () => {
        const samplePath = STATIC_FILE_PREFIX + 'sample';
        const store = createStoreWith({ files: { [samplePath]: '* A\n* B\n* C\n' } });
        await store.dispatch(archiveHeader(samplePath, headerId(store, 'A', samplePath)));
        await store.dispatch(archiveHeader(samplePath, headerId(store, 'B', samplePath)));

        undo(store);
        undo(store);

        expect(titlesIn(store, samplePath)).toEqual(['A', 'B', 'C']);
        expect(titlesIn(store, samplePath + '_archive')).toEqual([]);
      });

      it('archives into the pushed archive file when an edit is undone during the push', async () => {
        const client = createBackend(
          { [path]: '* A\n* B\n', [archivePath]: '* Old\n' },
          { holdUpdateOf: archivePath }
        );
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await archivePushStarted(client);
        store.dispatch(updateHeaderTitle(headerId(store, 'B'), 'B2'));
        await runFor(1);
        // Goes back to the state right after the archive file was loaded
        undo(store);
        await runFor(5);
        const shownMessages = [];
        store.subscribe(() => shownMessages.push(loadingMessage(store)));
        client.release();
        await runFor(10);

        expect(await archiving).toBe(true);
        expect(shownMessages).toContain(`Archived to ${archivePath}`);
        expect(neverLost(client, 'A')).toBe(true);
        expect(titlesIn(store, path)).toEqual(['B']);
        expect(titlesIn(store, archivePath)).toEqual(['Old', 'A']);
        expect(client.remote[path]).toEqual('* B\n');
        expect(client.remote[archivePath]).toEqual(fileText(store, archivePath));
        expect(isDirty(store, path)).toBe(false);
        expect(isDirty(store, archivePath)).toBe(false);
        expect(activePopup(store)).toBeFalsy();

        // And archiving is the step that undo reverts
        undo(store);
        await runFor(10);
        expect(client.remote[path]).toEqual('* A\n* B\n');
        expect(client.remote[archivePath]).toEqual('* Old\n');
      });

      // An archive action is a sync of the archive file: it waits for a
      // running sync of that file, and other syncs of it wait for it.
      it('keeps a header archived right after an undo whose upload is still running', async () => {
        const client = createBackend({ [path]: '* A\n* B\n* C\n', [archivePath]: '* Old\n' });
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n* C\n' },
        });
        await archive(store, 'A');
        const finishUndoUpload = client.holdNextPushOf(archivePath);
        undo(store);
        await runFor(1);
        expect(client.remote[path]).toEqual('* A\n* B\n* C\n');

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'B')));
        await runFor(5);
        // The upload of the undo arrives after anything the archive action
        // could have pushed meanwhile.
        finishUndoUpload();
        await runFor(15);

        expect(await archiving).toBe(true);
        expect(neverLost(client, 'B')).toBe(true);
        expect(client.remote[path]).toEqual('* A\n* C\n');
        expect(hasRemoteHeader(client.remote[archivePath], 'B')).toBe(true);
        expect(hasRemoteHeader(client.remote[archivePath], 'A')).toBe(false);
        expect(client.remote[archivePath]).toEqual(fileText(store, archivePath));
        expect(isDirty(store, archivePath)).toBe(false);
        expect(activePopup(store)).toBeFalsy();
      });

      it('archives after an undo whose upload arrived but is not answered yet', async () => {
        const client = createBackend({ [path]: '* A\n* B\n* C\n', [archivePath]: '* Old\n' });
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n* C\n' },
        });
        await archive(store, 'A');
        const answerUndoUpload = client.holdNextPushOf(archivePath, { arrived: true });
        undo(store);
        await runFor(1);
        expect(client.remote[archivePath]).toEqual('* Old\n');

        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'B')));
        await runFor(5);
        answerUndoUpload();
        await runFor(15);

        expect(await archiving).toBe(true);
        expect(client.remote[path]).toEqual('* A\n* C\n');
        expect(hasRemoteHeader(client.remote[archivePath], 'B')).toBe(true);
        expect(activePopup(store)).toBeFalsy();
      });

      it('syncs the archive file after an archive action when a sync of it is requested meanwhile', async () => {
        const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
        const store = createStoreWith({
          client,
          withLiveSync: true,
          files: { [path]: '* A\n* B\n' },
        });
        // The archive file with the header arrives on the server, the
        // answer takes longer than the 5 seconds of `lastSyncAt`.
        const answerArchivePush = client.holdNextPushOf(archivePath, { arrived: true });
        const archiving = store.dispatch(archiveHeader(path, headerId(store, 'A')));
        await archivePushStarted(client);
        await runFor(6);
        store.dispatch(sync({ path: archivePath, shouldSuppressMessages: true }));
        await runFor(1);
        const syncsOfArchiveFile = () =>
          client.getFileContentsAndMetadata.mock.calls.filter(([p]) => p === archivePath).length;
        const syncsDuringArchiving = syncsOfArchiveFile();
        // Only the archive action itself looked at the archive file
        expect(syncsDuringArchiving).toBe(1);
        answerArchivePush();
        await runFor(15);

        expect(await archiving).toBe(true);
        // The requested sync ran after the archive action
        expect(syncsOfArchiveFile()).toBeGreaterThan(syncsDuringArchiving);
        expect(titlesIn(store, path)).toEqual(['B']);
        expect(titlesIn(store, archivePath)).toEqual(['Old', 'A']);
        expect(client.remote[path]).toEqual('* B\n');
        expect(client.remote[archivePath]).toEqual(fileText(store, archivePath));
        expect(pushedPaths(client).filter((p) => p === archivePath)).toHaveLength(1);
        expect(isDirty(store, archivePath)).toBe(false);
        expect(store.getState().base.get('isLoading').toJS()).toEqual([]);
        expect(activePopup(store)).toBeFalsy();
      });

      it('marks both files as unsynced on undo and redo with live sync off', async () => {
        const client = createBackend({ [path]: '* A\n* B\n', [archivePath]: '* Old\n' });
        const store = createStoreWith({ client, files: { [path]: '* A\n* B\n' } });
        await archive(store, 'A');
        expect(pushedPaths(client)).toEqual([archivePath]);
        expect(isDirty(store, path)).toBe(true);
        expect(isDirty(store, archivePath)).toBe(false);

        undo(store);
        await runFor(10);

        expect(titlesIn(store, path)).toEqual(['A', 'B']);
        expect(titlesIn(store, archivePath)).toEqual(['Old']);
        expect(isDirty(store, path)).toBe(true);
        expect(isDirty(store, archivePath)).toBe(true);
        expect(pushedPaths(client)).toEqual([archivePath]);

        redo(store);
        await runFor(10);
        expect(isDirty(store, path)).toBe(true);
        expect(isDirty(store, archivePath)).toBe(true);
        expect(pushedPaths(client)).toEqual([archivePath]);

        // The sync button pushes both files
        store.dispatch(sync({ forceAction: 'manual' }));
        await runFor(10);
        expect(client.remote[path]).toEqual('* B\n');
        expect(hasRemoteHeader(client.remote[archivePath], 'A')).toBe(true);
        expect(isDirty(store, path)).toBe(false);
        expect(isDirty(store, archivePath)).toBe(false);
        expect(activePopup(store)).toBeFalsy();
      });
    });
  });
});
