import { applyMiddleware, createStore } from 'redux';
import thunk from 'redux-thunk';
import { List } from 'immutable';
import { ActionCreators } from 'redux-undo';

import rootReducer from '../reducers';
import liveSync from '../middleware/live_sync';
import { readInitialState } from '../util/settings_persister';
import { getFileRecord, putFileRecord } from '../util/file_store';
import { addNewFile, overwriteServerVersion, setPath, sync, updateHeaderTitle } from './org';
import { closePopup, setIsOnline } from './base';
import { archiveHeader, createFile, downloadFile } from './sync_backend';
import FileChangedError from '../sync_backend_clients/file_changed_error';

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
    putListingRecord: async () => {},
    updateFileRecord: async (path, changes) => {
      if (records.has(path)) {
        records.set(path, { ...records.get(path), ...changes });
      }
    },
  };
});

// A sync back-end with one file. `clockAhead` is how much its clock is
// ahead of the one of the browser. Like a real one, it gives every version
// a name, and refuses a push that was made from another version unless
// `hasConditions` is false. The next push
//  - fails for organice although it arrives, with `loseNextAnswer`,
//  - arrives, but is never answered, with `withholdNextAnswer`,
//  - fails for organice and only arrives when the function returned by
//    `delayNextPush` is called,
//  - finds the text that `changeBeforeNextPush` is called with.
const createBackend = (initialContents, { clockAhead = 0, hasConditions = true } = {}) => {
  const file = {};
  let writes = 0;
  const write = (contents) => {
    writes += 1;
    file.contents = contents;
    file.lastModifiedAt = new Date(Date.now() + clockAhead).toISOString();
    file.version = hasConditions ? `version ${writes}` : undefined;
  };
  write(initialContents);

  let onNextPush = null;
  const backend = {
    contents: () => file.contents,
    changeElsewhere: write,
    loseNextAnswer: () => {
      onNextPush = (push) => {
        push();
        throw new TypeError('Load failed');
      };
    },
    withholdNextAnswer: () => {
      onNextPush = (push) => {
        push();
        return new Promise(() => {});
      };
    },
    delayNextPush: () => {
      let latePush;
      onNextPush = (push) => {
        latePush = push;
        throw new TypeError('Load failed');
      };
      return () => latePush();
    },
    changeBeforeNextPush: (contents) => {
      onNextPush = (push) => {
        write(contents);
        push();
      };
    },
    createFile: jest.fn(async (_, contents) => write(contents)),
    getDirectoryListing: jest.fn(async () => ({ listing: List(), hasMore: false })),
    getFileContents: jest.fn(async () => file.contents),
    getFileContentsAndMetadata: jest.fn(async () => ({ ...file })),
    updateFile: jest.fn(async (_, contents, { version } = {}) => {
      const push = () => {
        if (version !== file.version) {
          throw new FileChangedError();
        }
        write(contents);
      };
      const interfere = onNextPush;
      onNextPush = null;
      if (interfere) {
        await interfere(push);
      } else {
        push();
      }
    }),
  };
  return backend;
};

const createStoreWith = (backend, { shouldLiveSync = true, online = true } = {}) => {
  const state = readInitialState();
  state.base = state.base.set('online', online).set('shouldLiveSync', shouldLiveSync);
  state.syncBackend = state.syncBackend.set('client', backend).set('isAuthenticated', true);
  return createStore(rootReducer, state, applyMiddleware(thunk, liveSync));
};

const flushPromises = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

// Runs the first sync after an edit, not the debounced ones.
const runDueTimers = async () => {
  await flushPromises();
  jest.advanceTimersByTime(0);
  await flushPromises();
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

  describe('a push that the server refuses', () => {
    it('asks when the file changed elsewhere between the download and the push', async () => {
      const backend = createBackend('* A\n');
      const store = await openFile(backend);
      const shownMessages = [];
      store.subscribe(() => shownMessages.push(store.getState().base.get('loadingMessage')));
      backend.changeBeforeNextPush('* Changed elsewhere\n');

      editTitle(store, path, 'Edited');
      await settle();

      expect(activePopupType(store)).toEqual('sync-confirmation');
      expect(activePopup(store).getIn(['data', 'serverContents'])).toEqual('* Changed elsewhere\n');
      expect(backend.contents()).toEqual('* Changed elsewhere\n');
      expect(titlesOf(store, path)).toEqual(['Edited']);
      expect(fileOf(store, path).get('isDirty')).toBe(true);
      expect(shownMessages.filter((message) => /error/.test(message))).toEqual([]);
      expect(store.getState().base.get('isLoading').toJS()).toEqual([]);

      await overwrite(store);
      expect(backend.contents()).toEqual('* Edited\n');
    });

    it('asks again when the file changes right before it is overwritten', async () => {
      const backend = createBackend('* A\n');
      const store = await openFile(backend);
      backend.changeElsewhere('* Changed elsewhere\n');
      editTitle(store, path, 'Edited');
      await settle();

      backend.changeBeforeNextPush('* Changed again\n');
      await overwrite(store);

      expect(activePopupType(store)).toEqual('sync-confirmation');
      expect(backend.contents()).toEqual('* Changed again\n');
    });

    it('is no conflict when the file has the same text now', async () => {
      const backend = createBackend('* A\n');
      const store = await openFile(backend);
      backend.changeBeforeNextPush('* Edited\n');

      editTitle(store, path, 'Edited');
      await settle();

      expect(activePopupType(store)).toBeUndefined();
      expect(fileOf(store, path).get('isDirty')).toBe(false);
    });

    it('shows an error when the server refuses every push', async () => {
      const backend = createBackend('* A\n');
      const store = await openFile(backend);
      const shownMessages = [];
      store.subscribe(() => shownMessages.push(store.getState().base.get('loadingMessage')));
      backend.updateFile.mockImplementation(() => Promise.reject(new FileChangedError()));

      editTitle(store, path, 'Edited');
      await settle();

      expect(shownMessages).toContain(
        `There was an error pushing the file ${path}: FileChangedError: The file changed on the server.`
      );
      expect(fileOf(store, path).get('isDirty')).toBe(true);
    });
  });

  describe('a push that arrives after organice gave it up', () => {
    it('does not overwrite a newer push', async () => {
      const backend = createBackend('* A\n');
      const store = await openFile(backend);
      const arrive = backend.delayNextPush();

      editTitle(store, path, 'Edited');
      await runDueTimers();
      editTitle(store, path, 'Edited twice');
      await settle();
      expect(backend.contents()).toEqual('* Edited twice\n');

      expect(arrive).toThrow(FileChangedError);
      expect(backend.contents()).toEqual('* Edited twice\n');
      expect(activePopupType(store)).toBeUndefined();
    });

    it('is no conflict when it arrives before the newer push', async () => {
      const backend = createBackend('* A\n');
      const store = await openFile(backend);
      const arrive = backend.delayNextPush();

      editTitle(store, path, 'Edited');
      await runDueTimers();
      editTitle(store, path, 'Edited twice');
      const { getFileContentsAndMetadata } = backend;
      const download = getFileContentsAndMetadata.getMockImplementation();
      getFileContentsAndMetadata.mockImplementationOnce(async (...args) => {
        const downloaded = await download(...args);
        arrive();
        return downloaded;
      });
      await settle();

      expect(activePopupType(store)).toBeUndefined();
      expect(backend.contents()).toEqual('* Edited twice\n');
      expect(fileOf(store, path).get('isDirty')).toBe(false);
    });
  });

  describe('a file created in the file browser', () => {
    const contents = '* First header\nExtend the file from here.';

    // What the button of the file browser does.
    const createNewFile = (backend) => {
      const store = createStoreWith(backend);
      store.dispatch(createFile(path, contents));
      store.dispatch(addNewFile(path, contents));
      store.dispatch(setPath(path));
      return store;
    };

    it('is no conflict with its first edit', async () => {
      const backend = createBackend('');
      const store = createNewFile(backend);
      await settle();

      editTitle(store, path, 'Edited');
      await settle();

      expect(activePopupType(store)).toBeUndefined();
      expect(backend.contents()).toMatch(/^\* Edited\n/);
      expect(fileOf(store, path).get('isDirty')).toBe(false);
    });

    it('has the synced text in its local copy when it is edited while it is created', async () => {
      const backend = createBackend('');
      let finishCreation;
      backend.createFile.mockImplementation(
        () => new Promise((resolve) => (finishCreation = resolve))
      );
      // No sync, as if organice was closed before it.
      backend.getFileContentsAndMetadata.mockImplementation(() => new Promise(() => {}));
      const store = createNewFile(backend);
      editTitle(store, path, 'Edited');
      await runDueTimers();
      finishCreation();
      await flushPromises();

      const record = await getFileRecord(path);
      expect(record).toMatchObject({ isDirty: true, syncedContents: contents });
      expect(record.contents).toMatch(/^\* Edited\n/);
    });
  });

  it('syncs with a server that has no versions', async () => {
    const backend = createBackend('* A\n', { hasConditions: false });
    const store = await openFile(backend);

    editTitle(store, path, 'Edited');
    await settle();
    expect(backend.contents()).toEqual('* Edited\n');

    backend.changeElsewhere('* Changed elsewhere\n');
    editTitle(store, path, 'Edited twice');
    await settle();
    expect(activePopupType(store)).toEqual('sync-confirmation');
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
      await runDueTimers();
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
      await runDueTimers();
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
      await runDueTimers();
      backend.changeElsewhere('* Changed elsewhere\n');
      editTitle(store, path, 'Edited twice');
      await settle();

      expect(activePopupType(store)).toEqual('sync-confirmation');
      expect(backend.contents()).toEqual('* Changed elsewhere\n');
    });
  });

  // E.g. because iOS ended it while the phone was locked.
  describe('organice is closed during a push that arrives', () => {
    it.each([
      ['a sync', (store) => store.dispatch(sync({ path }))],
      [
        'archiving, which pushes the unsynced changes of the archive file first',
        (store) => {
          const sourcePath = path.replace('_archive', '');
          store.dispatch(addNewFile(sourcePath, '* Archived\n'));
          const headerId = fileOf(store, sourcePath).getIn(['headers', 0, 'id']);
          store.dispatch(archiveHeader(sourcePath, headerId));
        },
      ],
    ])('is no conflict with edits made after opening it again: %s', async (_, push) => {
      path = `${path}_archive`;
      const backend = createBackend('* A\n');
      const store = await openFile(backend, { shouldLiveSync: false });
      editTitle(store, path, 'Edited');
      await settle();
      backend.withholdNextAnswer();
      push(store);
      await settle();
      expect(backend.contents()).toEqual('* Edited\n');
      expect(fileOf(store, path).get('isDirty')).toBe(true);

      const reopenedStore = createStoreWith(backend, { shouldLiveSync: false, online: false });
      reopenedStore.dispatch(downloadFile(path));
      await settle();
      reopenedStore.dispatch(setPath(path));
      expect(titlesOf(reopenedStore, path)).toEqual(['Edited']);
      editTitle(reopenedStore, path, 'Edited twice');
      reopenedStore.dispatch(setIsOnline(true));
      reopenedStore.dispatch(sync({ path }));
      await settle();

      expect(activePopupType(reopenedStore)).toBeUndefined();
      expect(backend.contents()).toEqual('* Edited twice\n');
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

    it('is not pulled when the server has the same text', async () => {
      const backend = createBackend('* A\n');
      const store = createStoreWith(backend);
      store.dispatch({ type: 'PARSE_FILE', path, contents: '* A\n' });
      store.dispatch({ type: 'SET_DIRTY', path, isDirty: false });
      const headers = fileOf(store, path).get('headers');

      store.dispatch(sync({ path }));
      await settle();

      expect(fileOf(store, path).get('headers')).toBe(headers);
      expect(fileOf(store, path).get('syncedContents')).toEqual('* A\n');
      expect(await getFileRecord(path)).toMatchObject({ syncedContents: '* A\n', isDirty: false });
    });

    it('is pulled when it has no unsynced changes and the server has another text', async () => {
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
