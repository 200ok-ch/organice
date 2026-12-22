import { applyMiddleware, createStore } from 'redux';
import thunk from 'redux-thunk';
import { ActionCreators } from 'redux-undo';

import rootReducer from '../reducers';
import liveSync from '../middleware/live_sync';
import { readInitialState } from '../util/settings_persister';
import { getFileRecord, putFileRecord } from '../util/file_store';
import { overwriteServerVersion, setPath, sync, updateHeaderTitle } from './org';
import { closePopup } from './base';
import { downloadFile } from './sync_backend';

// Local copies of files, in memory. Plain functions, because the Jest
// configuration resets mocks before every test.
jest.mock('../util/file_store', () => {
  const records = new Map();
  return {
    ...jest.requireActual('../util/file_store'),
    getFileRecord: async (path) => records.get(path),
    putFileRecord: async (record) => {
      records.set(record.path, record);
    },
    updateFileRecord: async (path, changes) => {
      if (records.has(path)) {
        records.set(path, { ...records.get(path), ...changes });
      }
    },
  };
});

// A sync back-end with one file. `clockAhead` is how much its clock is
// ahead of the one of the browser. The next push fails for organice with
// `loseNextAnswer`, although it arrives.
const createBackend = (initialContents, { clockAhead = 0 } = {}) => {
  const file = {};
  const write = (contents) => {
    file.contents = contents;
    file.lastModifiedAt = new Date(Date.now() + clockAhead).toISOString();
  };
  write(initialContents);

  const backend = {
    contents: () => file.contents,
    changeElsewhere: write,
    loseNextAnswer: () => (backend.losesAnswer = true),
    losesAnswer: false,
    getFileContents: jest.fn(async () => file.contents),
    getFileContentsAndMetadata: jest.fn(async () => ({ ...file })),
    updateFile: jest.fn(async (_, contents) => {
      write(contents);
      if (backend.losesAnswer) {
        backend.losesAnswer = false;
        throw new TypeError('Load failed');
      }
    }),
  };
  return backend;
};

const createStoreWith = (backend, { shouldLiveSync = true } = {}) => {
  const state = readInitialState();
  state.base = state.base.set('online', true).set('shouldLiveSync', shouldLiveSync);
  state.syncBackend = state.syncBackend.set('client', backend).set('isAuthenticated', true);
  return createStore(rootReducer, state, applyMiddleware(thunk, liveSync));
};

const flushPromises = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

// Runs everything that is due: debounced saves and syncs, pushes,
// messages that disappear.
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await flushPromises();
    jest.advanceTimersByTime(3500);
  }
  await flushPromises();
};

const fileOf = (store, path) => store.getState().org.present.getIn(['files', path]);

const titlesOf = (store, path) =>
  fileOf(store, path)
    .get('headers')
    .map((header) => header.getIn(['titleLine', 'rawTitle']))
    .toJS();

const editTitle = (store, path, newTitle) =>
  store.dispatch(updateHeaderTitle(fileOf(store, path).getIn(['headers', 0, 'id']), newTitle));

const activePopup = (store) => store.getState().base.get('activePopup');
const activePopupType = (store) => store.getState().base.getIn(['activePopup', 'type']);

// What the button "Overwrite server version" does.
const overwrite = async (store) => {
  const data = activePopup(store).get('data');
  store.dispatch(overwriteServerVersion(data.get('path'), data.get('serverContents')));
  store.dispatch(closePopup());
  await settle();
};

// Debounced syncs and saves are kept per path across tests, so every
// test uses a path of its own.
let testNumber = 0;
let path;

const openFile = async (backend, options) => {
  const store = createStoreWith(backend, options);
  store.dispatch(downloadFile(path));
  await settle();
  store.dispatch(setPath(path));
  return store;
};

describe('sync conflicts', () => {
  beforeEach(() => {
    testNumber += 1;
    path = `/conflicts-${testNumber}/a.org`;
    jest.useFakeTimers();
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
    localStorage.clear();
  });

  it('asks when the file changed elsewhere right after a sync', async () => {
    const backend = createBackend('* A\n');
    const store = createStoreWith(backend);
    store.dispatch(downloadFile(path));
    await flushPromises();
    store.dispatch(setPath(path));

    backend.changeElsewhere('* Changed elsewhere\n');
    editTitle(store, path, 'Edited');
    await settle();

    expect(activePopupType(store)).toEqual('sync-confirmation');
    expect(backend.contents()).toEqual('* Changed elsewhere\n');
    expect(backend.updateFile).not.toHaveBeenCalled();
  });

  // The suspected cause of https://github.com/200ok-ch/organice/issues/1125
  it.each([60000, -60000])(
    'does not ask when the clock of the server differs by %i ms',
    async (clockAhead) => {
      const backend = createBackend('* A\n', { clockAhead });
      const store = await openFile(backend);

      editTitle(store, path, 'Edited');
      await settle();
      editTitle(store, path, 'Edited twice');
      await settle();

      expect(activePopupType(store)).toBeUndefined();
      expect(backend.contents()).toEqual('* Edited twice\n');
      expect(fileOf(store, path).get('isDirty')).toBe(false);
    }
  );

  it('does not pull a file again that did not change', async () => {
    const backend = createBackend('* A\n', { clockAhead: 60000 });
    const store = await openFile(backend);
    const headers = fileOf(store, path).get('headers');

    store.dispatch(sync({ path }));
    await settle();

    expect(fileOf(store, path).get('headers')).toBe(headers);
  });

  it('pulls a change from elsewhere when there are no unsynced changes', async () => {
    const backend = createBackend('* A\n');
    const store = await openFile(backend);

    backend.changeElsewhere('* Changed elsewhere\n');
    store.dispatch(sync({ path }));
    await settle();

    expect(titlesOf(store, path)).toEqual(['Changed elsewhere']);
    expect(fileOf(store, path).get('syncedContents')).toEqual('* Changed elsewhere\n');
  });

  it('pulls the server version when the user decides so', async () => {
    const backend = createBackend('* A\n');
    const store = await openFile(backend);
    backend.changeElsewhere('* Changed elsewhere\n');
    editTitle(store, path, 'Edited');
    await settle();

    store.dispatch(closePopup());
    store.dispatch(sync({ path, forceAction: 'pull' }));
    await settle();

    expect(titlesOf(store, path)).toEqual(['Changed elsewhere']);
    expect(fileOf(store, path).get('isDirty')).toBe(false);
    expect(activePopupType(store)).toBeUndefined();
  });

  it('overwrites the server version when the user decides so', async () => {
    const backend = createBackend('* A\n');
    const store = await openFile(backend);
    backend.changeElsewhere('* Changed elsewhere\n');
    editTitle(store, path, 'Edited');
    await settle();

    await overwrite(store);

    expect(backend.contents()).toEqual('* Edited\n');
    expect(fileOf(store, path).get('isDirty')).toBe(false);
    expect(activePopupType(store)).toBeUndefined();
  });

  it('asks again when the file changed once more before the user overwrites it', async () => {
    const backend = createBackend('* A\n');
    const store = await openFile(backend);
    backend.changeElsewhere('* Changed elsewhere\n');
    editTitle(store, path, 'Edited');
    await settle();

    backend.changeElsewhere('* Changed again\n');
    await overwrite(store);

    expect(activePopupType(store)).toEqual('sync-confirmation');
    expect(activePopup(store).getIn(['data', 'serverContents'])).toEqual('* Changed again\n');
    expect(backend.contents()).toEqual('* Changed again\n');

    await overwrite(store);
    expect(backend.contents()).toEqual('* Edited\n');
  });

  it('asks again after the user cancelled', async () => {
    const backend = createBackend('* A\n');
    const store = await openFile(backend);
    backend.changeElsewhere('* Changed elsewhere\n');
    editTitle(store, path, 'Edited');
    await settle();
    store.dispatch(closePopup());

    store.dispatch(sync({ path }));
    await settle();

    expect(activePopupType(store)).toEqual('sync-confirmation');
    expect(backend.contents()).toEqual('* Changed elsewhere\n');
  });

  it('does not ask when the same change was made elsewhere', async () => {
    const backend = createBackend('* A\n');
    const store = await openFile(backend, { shouldLiveSync: false });
    editTitle(store, path, 'Edited');
    backend.changeElsewhere('* Edited\n');

    store.dispatch(sync({ path }));
    await settle();

    expect(activePopupType(store)).toBeUndefined();
    expect(backend.updateFile).not.toHaveBeenCalled();
    expect(fileOf(store, path).get('isDirty')).toBe(false);
  });

  it('does not take half an emoji for a change on the server', async () => {
    const backend = createBackend('* A\n');
    const store = await openFile(backend);
    backend.updateFile.mockImplementation(async (_, contents) => {
      backend.changeElsewhere(contents.replace('\ud83d', '\ufffd'));
    });

    editTitle(store, path, 'Half \ud83d');
    await settle();
    editTitle(store, path, 'Whole');
    await settle();

    expect(activePopupType(store)).toBeUndefined();
    expect(backend.contents()).toEqual('* Whole\n');
  });

  // E.g. because iOS stopped the request in the background.
  describe('a push that arrived although it seemed to fail', () => {
    it('counts as synced', async () => {
      const backend = createBackend('* A\n');
      const store = await openFile(backend);
      backend.loseNextAnswer();

      editTitle(store, path, 'Edited');
      await settle();

      expect(activePopupType(store)).toBeUndefined();
      expect(backend.updateFile).toHaveBeenCalledTimes(1);
      expect(fileOf(store, path).get('isDirty')).toBe(false);
      expect(await getFileRecord(path)).toMatchObject({
        contents: '* Edited\n',
        syncedContents: '* Edited\n',
        isDirty: false,
      });
    });

    it('is no conflict with edits made since', async () => {
      const backend = createBackend('* A\n');
      const store = await openFile(backend);
      backend.loseNextAnswer();

      editTitle(store, path, 'Edited');
      await flushPromises();
      jest.advanceTimersByTime(0);
      await flushPromises();
      expect(backend.contents()).toEqual('* Edited\n');
      editTitle(store, path, 'Edited twice');
      await settle();

      expect(activePopupType(store)).toBeUndefined();
      expect(backend.contents()).toEqual('* Edited twice\n');
      expect(fileOf(store, path).get('isDirty')).toBe(false);
    });

    it('is no conflict with undoing the edit', async () => {
      const backend = createBackend('* A\n');
      const store = await openFile(backend);
      backend.loseNextAnswer();

      editTitle(store, path, 'Edited');
      await flushPromises();
      jest.advanceTimersByTime(0);
      await flushPromises();
      store.dispatch(ActionCreators.undo());
      await settle();

      expect(activePopupType(store)).toBeUndefined();
      expect(backend.contents()).toEqual('* A\n');
    });

    it('still asks when the file changed elsewhere after it', async () => {
      const backend = createBackend('* A\n');
      const store = await openFile(backend);
      backend.loseNextAnswer();

      editTitle(store, path, 'Edited');
      await flushPromises();
      jest.advanceTimersByTime(0);
      await flushPromises();
      backend.changeElsewhere('* Changed elsewhere\n');
      editTitle(store, path, 'Edited twice');
      await settle();

      expect(activePopupType(store)).toEqual('sync-confirmation');
      expect(backend.contents()).toEqual('* Changed elsewhere\n');
    });
  });

  describe('a local copy from before organice stored the synced text', () => {
    const syncRestoredCopy = async (backend, lastSyncAt) => {
      await putFileRecord({
        path,
        contents: '* Unsynced\n',
        isDirty: true,
        lastSyncAt: lastSyncAt.toISOString(),
      });
      const store = createStoreWith(backend);
      store.dispatch(downloadFile(path));
      await settle();
      return store;
    };

    it('is pushed when the file did not change on the server since', async () => {
      const backend = createBackend('* A\n');
      const store = await syncRestoredCopy(backend, new Date(Date.now() + 5000));

      expect(activePopupType(store)).toBeUndefined();
      expect(backend.contents()).toEqual('* Unsynced\n');
      expect(fileOf(store, path).get('syncedContents')).toEqual('* Unsynced\n');
    });

    it('asks when the file changed on the server since', async () => {
      const backend = createBackend('* Changed elsewhere\n');
      const store = await syncRestoredCopy(backend, new Date(Date.now() - 5000));

      expect(activePopupType(store)).toEqual('sync-confirmation');
      expect(backend.contents()).toEqual('* Changed elsewhere\n');
    });

    it('is pulled when it has no unsynced changes', async () => {
      const backend = createBackend('* A\n');
      const store = createStoreWith(backend);
      store.dispatch({ type: 'PARSE_FILE', path, contents: '* Old\n' });
      store.dispatch({ type: 'SET_DIRTY', path, isDirty: false });

      store.dispatch(sync({ path }));
      await settle();

      expect(titlesOf(store, path)).toEqual(['A']);
      expect(fileOf(store, path).get('syncedContents')).toEqual('* A\n');
    });

    it('is pulled when it has no unsynced changes and the file on the server is empty', async () => {
      const backend = createBackend('');
      const store = createStoreWith(backend);
      store.dispatch({ type: 'PARSE_FILE', path, contents: '* Old\n' });

      store.dispatch(sync({ path }));
      await settle();

      expect(titlesOf(store, path)).toEqual([]);
    });
  });

  it('pushes a restored local copy that was made from the version on the server', async () => {
    await putFileRecord({
      path,
      contents: '* Edited twice\n',
      isDirty: true,
      syncedContents: '* A\n',
      unconfirmedPushes: ['* Edited\n'],
      lastSyncAt: '2026-01-01T00:00:00.000Z',
    });
    // The answer to the push did not arrive before organice was closed.
    const backend = createBackend('* Edited\n');
    const store = createStoreWith(backend);
    store.dispatch(downloadFile(path));
    await settle();

    expect(activePopupType(store)).toBeUndefined();
    expect(backend.contents()).toEqual('* Edited twice\n');
  });
});
