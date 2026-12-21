import { fromJS } from 'immutable';
import { applyMiddleware, createStore } from 'redux';
import thunk from 'redux-thunk';
import { ActionCreators } from 'redux-undo';

import rootReducer from '../reducers';
import liveSync from '../middleware/live_sync';
import { readInitialState } from '../util/settings_persister';
import { getFileRecord, putFileRecord } from '../util/file_store';
import {
  addNewFile,
  insertCapture,
  refileSubtree,
  restoreUnsyncedLocalCopy,
  setPath,
  sync,
  updateHeaderTitle,
} from './org';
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

// A sync back-end in memory. Like a real one, it sets the modification
// time of a file on every write, so that the conflict check of `sync`
// compares real times. With `holdPushes`, pushes only arrive on the
// server when `finishPushes` is called.
const createBackend = (initialFiles, { holdPushes = false } = {}) => {
  const files = {};
  let heldPushes = [];
  const write = (path, contents) => {
    files[path] = { contents, lastModifiedAt: new Date().toISOString() };
  };
  Object.entries(initialFiles).forEach(([path, contents]) => write(path, contents));

  return {
    contentsOf: (path) => files[path].contents,
    changeElsewhere: write,
    finishPushes: () => {
      heldPushes.forEach((push) => push());
      heldPushes = [];
    },
    getFileContents: jest.fn(async (path) => files[path].contents),
    getFileContentsAndMetadata: jest.fn(async (path) => ({ ...files[path] })),
    createFile: jest.fn(async (path, contents) => write(path, contents)),
    updateFile: jest.fn((path, contents) =>
      holdPushes
        ? new Promise((resolve) =>
            heldPushes.push(() => {
              write(path, contents);
              resolve();
            })
          )
        : Promise.resolve(write(path, contents))
    ),
  };
};

const pushesOf = (backend, path) =>
  backend.updateFile.mock.calls.filter(([pushedPath]) => pushedPath === path).length;

const createStoreWith = (backend, { shouldLiveSync = true, captureTemplates = [] } = {}) => {
  const state = readInitialState();
  state.base = state.base.set('online', true).set('shouldLiveSync', shouldLiveSync);
  state.syncBackend = state.syncBackend.set('client', backend).set('isAuthenticated', true);
  state.capture = state.capture.set('captureTemplates', fromJS(captureTemplates));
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

const headerIdOf = (store, path, title) =>
  fileOf(store, path)
    .get('headers')
    .find((header) => header.getIn(['titleLine', 'rawTitle']) === title)
    .get('id');

const activePopupType = (store) => store.getState().base.getIn(['activePopup', 'type']);

const canUndo = (store) => store.getState().org.past.length > 0;

const loadFiles = async (store, paths, openedPath) => {
  paths.forEach((path) => store.dispatch(downloadFile(path)));
  await settle();
  store.dispatch(setPath(openedPath));
};

const editTitle = (store, path, title, newTitle) =>
  store.dispatch(updateHeaderTitle(headerIdOf(store, path, title), newTitle));

// Debounced syncs and saves are kept per path across tests, so every
// test uses paths of its own.
let testNumber = 0;
const pathsFor = (...names) => {
  testNumber += 1;
  return names.map((name) => `/undo-${testNumber}/${name}`);
};

describe('undo and redo', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    localStorage.clear();
  });

  it('pushes the undone edit with the normal conflict check and keeps the sync time', async () => {
    const [a] = pathsFor('a.org');
    const backend = createBackend({ [a]: '* Original\n' });
    const store = createStoreWith(backend);
    await loadFiles(store, [a], a);

    editTitle(store, a, 'Original', 'Edited');
    await settle();
    expect(backend.contentsOf(a)).toEqual('* Edited\n');
    const lastSyncAt = fileOf(store, a).get('lastSyncAt');

    store.dispatch(ActionCreators.undo());
    expect(fileOf(store, a).get('lastSyncAt')).toEqual(lastSyncAt);
    expect(fileOf(store, a).get('isDirty')).toBe(true);
    await settle();

    expect(backend.contentsOf(a)).toEqual('* Original\n');
    expect(activePopupType(store)).toBeUndefined();
    expect(fileOf(store, a).get('isDirty')).toBe(false);
  });

  it('asks the user when the file changed elsewhere since the last sync', async () => {
    const [a] = pathsFor('a.org');
    const backend = createBackend({ [a]: '* Original\n' });
    const store = createStoreWith(backend);
    await loadFiles(store, [a], a);

    editTitle(store, a, 'Original', 'Edited');
    await settle();
    backend.changeElsewhere(a, '* Changed elsewhere\n');
    const pushes = pushesOf(backend, a);

    store.dispatch(ActionCreators.undo());
    await settle();

    expect(activePopupType(store)).toEqual('sync-confirmation');
    expect(pushesOf(backend, a)).toEqual(pushes);
    expect(backend.contentsOf(a)).toEqual('* Changed elsewhere\n');
  });

  it('undoes and redoes a refile to another file in both files', async () => {
    const [a, b] = pathsFor('a.org', 'b.org');
    const backend = createBackend({ [a]: '* Task\n* Other\n', [b]: '* Target\n' });
    const store = createStoreWith(backend);
    await loadFiles(store, [a, b], a);

    store.dispatch(
      refileSubtree(a, headerIdOf(store, a, 'Task'), b, headerIdOf(store, b, 'Target'))
    );
    await settle();
    expect(backend.contentsOf(a)).toEqual('* Other\n');
    expect(backend.contentsOf(b)).toEqual('* Target\n** Task\n');

    store.dispatch(ActionCreators.undo());
    expect(fileOf(store, a).get('isDirty')).toBe(true);
    expect(fileOf(store, b).get('isDirty')).toBe(true);
    await settle();

    expect(backend.contentsOf(a)).toEqual('* Task\n* Other\n');
    expect(backend.contentsOf(b)).toEqual('* Target\n');
    expect((await getFileRecord(a)).contents).toEqual('* Task\n* Other\n');
    expect((await getFileRecord(b)).contents).toEqual('* Target\n');
    expect(activePopupType(store)).toBeUndefined();

    store.dispatch(ActionCreators.redo());
    await settle();

    expect(backend.contentsOf(a)).toEqual('* Other\n');
    expect(backend.contentsOf(b)).toEqual('* Target\n** Task\n');
    expect(activePopupType(store)).toBeUndefined();
  });

  it('removes an undone capture from the capture target on the server', async () => {
    const [a, inbox] = pathsFor('a.org', 'inbox.org');
    const backend = createBackend({ [a]: '* Main\n', [inbox]: '* Inbox\n' });
    const template = {
      description: 'Inbox',
      headerPaths: [],
      iconName: 'inbox',
      id: 'undo-inbox',
      isAvailableInAllOrgFiles: true,
      letter: 'i',
      file: inbox,
      orgFilesWhereAvailable: [],
      shouldPrepend: false,
      template: '* TODO %?',
    };
    const store = createStoreWith(backend, { captureTemplates: [template] });
    await loadFiles(store, [a, inbox], a);

    store.dispatch(insertCapture('undo-inbox', '* TODO Captured', false));
    await settle();
    expect(backend.contentsOf(inbox)).toEqual('* Inbox\n* TODO Captured\n');

    store.dispatch(ActionCreators.undo());
    await settle();

    expect(backend.contentsOf(inbox)).toEqual('* Inbox\n');
    expect(backend.contentsOf(a)).toEqual('* Main\n');
  });

  it('does not push other files with unsynced edits over their remote changes', async () => {
    const [a, b] = pathsFor('a.org', 'b.org');
    const backend = createBackend({ [a]: '* A\n', [b]: '* B\n' });
    const store = createStoreWith(backend);
    await loadFiles(store, [a, b], b);

    // B changes elsewhere, then here: the sync of B asks the user, who
    // has not answered yet.
    jest.advanceTimersByTime(10000);
    backend.changeElsewhere(b, '* B changed elsewhere\n');
    editTitle(store, b, 'B', 'B edited here');
    await settle();
    expect(activePopupType(store)).toEqual('sync-confirmation');
    store.dispatch(closePopup());

    store.dispatch(setPath(a));
    editTitle(store, a, 'A', 'A edited');
    await settle();
    store.dispatch(ActionCreators.undo());
    await settle();

    expect(backend.contentsOf(a)).toEqual('* A\n');
    expect(backend.contentsOf(b)).toEqual('* B changed elsewhere\n');
    expect(pushesOf(backend, b)).toEqual(0);
    expect(fileOf(store, b).get('isDirty')).toBe(true);
  });

  it('cannot undo across a pull: the pulled content stays', async () => {
    const [a] = pathsFor('a.org');
    const backend = createBackend({ [a]: '* Original\n' });
    const store = createStoreWith(backend);
    await loadFiles(store, [a], a);

    editTitle(store, a, 'Original', 'Edited');
    await settle();
    backend.changeElsewhere(a, '* Changed elsewhere\n');
    store.dispatch(sync({ path: a }));
    await settle();
    expect(titlesOf(store, a)).toEqual(['Changed elsewhere']);
    expect(canUndo(store)).toBe(false);

    store.dispatch(ActionCreators.undo());
    await settle();

    expect(titlesOf(store, a)).toEqual(['Changed elsewhere']);
    expect(backend.contentsOf(a)).toEqual('* Changed elsewhere\n');
  });

  it('undoes a refile to another file whose remote version changed: asks for that file, pushes the other', async () => {
    const [a, b] = pathsFor('a.org', 'b.org');
    const backend = createBackend({ [a]: '* Task\n* Other\n', [b]: '* Target\n' });
    const store = createStoreWith(backend);
    await loadFiles(store, [a, b], a);

    store.dispatch(
      refileSubtree(a, headerIdOf(store, a, 'Task'), b, headerIdOf(store, b, 'Target'))
    );
    await settle();
    jest.advanceTimersByTime(10000);
    backend.changeElsewhere(b, '* Target changed elsewhere\n');
    const pushesOfB = pushesOf(backend, b);

    store.dispatch(ActionCreators.undo());
    await settle();

    expect(backend.contentsOf(a)).toEqual('* Task\n* Other\n');
    expect(activePopupType(store)).toEqual('sync-confirmation');
    expect(store.getState().base.getIn(['activePopup', 'data', 'path'])).toEqual(b);
    expect(pushesOf(backend, b)).toEqual(pushesOfB);
    expect(backend.contentsOf(b)).toEqual('* Target changed elsewhere\n');
    expect(fileOf(store, b).get('isDirty')).toBe(true);
  });

  it('does not push other files over their remote changes when a sync waits for a running push', async () => {
    const [a, b] = pathsFor('a.org', 'b.org');
    const backend = createBackend({ [a]: '* A\n', [b]: '* B\n' }, { holdPushes: true });
    const store = createStoreWith(backend);
    await loadFiles(store, [a, b], b);

    // B changes elsewhere, then here: the sync of B asks the user, who
    // has not answered yet.
    jest.advanceTimersByTime(10000);
    backend.changeElsewhere(b, '* B changed elsewhere\n');
    editTitle(store, b, 'B', 'B edited here');
    await settle();
    expect(activePopupType(store)).toEqual('sync-confirmation');
    store.dispatch(closePopup());

    // A is pushed slowly; the next edit of A waits for that push.
    store.dispatch(setPath(a));
    editTitle(store, a, 'A', 'A edited');
    await settle();
    editTitle(store, a, 'A edited', 'A edited again');
    await settle();
    for (let i = 0; i < 5; i++) {
      backend.finishPushes();
      await settle();
    }

    expect(backend.contentsOf(a)).toEqual('* A edited again\n');
    expect(pushesOf(backend, b)).toEqual(0);
    expect(backend.contentsOf(b)).toEqual('* B changed elsewhere\n');
  });

  it('keeps the saved openness of headers when undoing the first edit after loading', async () => {
    const [a] = pathsFor('a.org');
    localStorage.setItem('headerOpenness', JSON.stringify({ [a]: [['Parent']] }));
    const backend = createBackend({ [a]: '* Parent\n** Child\n* Other\n' });
    const store = createStoreWith(backend);
    const isOpened = (title) =>
      fileOf(store, a)
        .get('headers')
        .find((header) => header.getIn(['titleLine', 'rawTitle']) === title)
        .get('opened');

    // As `OrgFile` opens a file.
    store.dispatch(setPath(a));
    store.dispatch(downloadFile(a));
    await settle();
    expect(isOpened('Parent')).toBe(true);

    editTitle(store, a, 'Other', 'Other edited');
    store.dispatch(ActionCreators.undo());

    expect(titlesOf(store, a)).toEqual(['Parent', 'Child', 'Other']);
    expect(isOpened('Parent')).toBe(true);
  });

  describe('starts the history again when a file is loaded', () => {
    // Edits one file, then loads another one with `load`.
    const editThenLoad = async (load) => {
      const [a, b] = pathsFor('a.org', 'b.org');
      const backend = createBackend({ [a]: '* A\n', [b]: '* B\n' });
      const store = createStoreWith(backend);
      await loadFiles(store, [a], a);
      editTitle(store, a, 'A', 'A edited');
      await load(store, b);
      return { store, a, b };
    };

    const download = async (store, b) => {
      store.dispatch(downloadFile(b));
      await settle();
    };
    const create = async (store, b) => store.dispatch(addNewFile(b, '* New\n'));
    const restoreLocalCopy = async (store, b) => {
      await putFileRecord({ path: b, contents: '* B unsynced\n', isDirty: true });
      await store.dispatch(restoreUnsyncedLocalCopy(b));
    };

    it.each([
      ['by downloading it', download],
      ['by creating it', create],
      ['by restoring a local copy of it with unsynced edits', restoreLocalCopy],
    ])('%s', async (_, load) => {
      const { store } = await editThenLoad(load);

      expect(canUndo(store)).toBe(false);
      expect(store.getState().org.future).toEqual([]);
    });

    it('by pulling a file other than the open one', async () => {
      const [a, b] = pathsFor('a.org', 'b.org');
      const backend = createBackend({ [a]: '* A\n', [b]: '* B\n' });
      const store = createStoreWith(backend);
      await loadFiles(store, [a, b], a);
      editTitle(store, a, 'A', 'A edited');
      await settle();
      expect(canUndo(store)).toBe(true);

      backend.changeElsewhere(b, '* B changed elsewhere\n');
      store.dispatch(sync({ path: b }));
      await settle();

      expect(titlesOf(store, b)).toEqual(['B changed elsewhere']);
      expect(canUndo(store)).toBe(false);
      expect(titlesOf(store, a)).toEqual(['A edited']);
    });

    it('and the next undo keeps the loaded file', async () => {
      const { store, a, b } = await editThenLoad(restoreLocalCopy);

      editTitle(store, a, 'A edited', 'A edited twice');
      store.dispatch(ActionCreators.undo());

      expect(titlesOf(store, a)).toEqual(['A edited']);
      expect(titlesOf(store, b)).toEqual(['B unsynced']);
    });
  });

  it('without live sync, marks the undone files as unsynced and pushes them on sync', async () => {
    const [a] = pathsFor('a.org');
    const backend = createBackend({ [a]: '* Original\n' });
    const store = createStoreWith(backend, { shouldLiveSync: false });
    await loadFiles(store, [a], a);

    editTitle(store, a, 'Original', 'Edited');
    store.dispatch(sync({ forceAction: 'manual' }));
    await settle();
    expect(backend.contentsOf(a)).toEqual('* Edited\n');
    const pushes = pushesOf(backend, a);

    store.dispatch(ActionCreators.undo());
    await settle();

    expect(pushesOf(backend, a)).toEqual(pushes);
    expect(fileOf(store, a).get('isDirty')).toBe(true);
    expect(await getFileRecord(a)).toMatchObject({ contents: '* Original\n', isDirty: true });

    store.dispatch(sync({ forceAction: 'manual' }));
    await settle();

    expect(backend.contentsOf(a)).toEqual('* Original\n');
    expect(activePopupType(store)).toBeUndefined();
  });

  it('ends with the last state on the server after edits and undos during a slow push', async () => {
    const [a] = pathsFor('a.org');
    const backend = createBackend({ [a]: '* Original\n' }, { holdPushes: true });
    const store = createStoreWith(backend);
    await loadFiles(store, [a], a);

    editTitle(store, a, 'Original', 'First');
    await settle();
    expect(backend.updateFile).toHaveBeenCalledTimes(1);

    // Edit and undo while the first push is running, undo and redo
    // while the next one is running.
    editTitle(store, a, 'First', 'Second');
    await settle();
    store.dispatch(ActionCreators.undo());
    await settle();
    backend.finishPushes();
    await settle();
    store.dispatch(ActionCreators.undo());
    await settle();
    store.dispatch(ActionCreators.redo());
    await settle();
    expect(titlesOf(store, a)).toEqual(['First']);

    for (let i = 0; i < 5; i++) {
      backend.finishPushes();
      await settle();
    }

    expect(backend.contentsOf(a)).toEqual('* First\n');
    expect(activePopupType(store)).toBeUndefined();
    expect(fileOf(store, a).get('isDirty')).toBe(false);
    // Nothing was pulled, which would have started the history again.
    expect(canUndo(store)).toBe(true);
  });
});
