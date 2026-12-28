import Store from '../store';
import { readInitialState, subscribeToChanges } from './settings_persister';
import {
  restoreBaseSettings,
  setEnableHeaderDragReordering,
  setEnableHeaderSwipeActions,
  setShouldLiveSync,
  setShouldTapTodoToAdvance,
  setTheme,
  setVisualStyle,
} from '../actions/base';

describe('Settings persister', () => {
  let store;
  beforeEach(() => {
    const initialState = readInitialState();
    store = Store(initialState);
    subscribeToChanges(store)();
  });

  afterEach(() => {
    localStorage.clear();
  });

  test('Do not persist nonsense like like "false" for settings without default', () => {
    expect(localStorage.getItem('showClockDisplay')).not.toBe('false');
    expect(localStorage.getItem('showClockDisplay')).toBe(null);
  });

  test('Does persist given default values, for example colorScheme', () => {
    expect(localStorage.getItem('colorScheme')).toBe('OS');
  });

  describe('Boolean settings that default to true', () => {
    beforeEach(() => {
      // Avoid pushing the changed settings to a (non-existent) sync backend.
      store.dispatch(restoreBaseSettings({ shouldStoreSettingsInSyncBackend: false }));
    });

    test('Persists false to localStorage', () => {
      store.dispatch(setShouldLiveSync(false));
      subscribeToChanges(store)();
      expect(localStorage.getItem('shouldLiveSync')).toBe('false');
    });

    test('Restores false from localStorage', () => {
      localStorage.setItem('shouldLiveSync', 'false');
      expect(readInitialState().base.get('shouldLiveSync')).toBe(false);
    });

    test('Keeps false after a reload', () => {
      store.dispatch(setShouldLiveSync(false));
      subscribeToChanges(store)();
      expect(readInitialState().base.get('shouldLiveSync')).toBe(false);
    });

    test('Falls back to the default when nothing is stored', () => {
      localStorage.clear();
      expect(readInitialState().base.get('shouldLiveSync')).toBe(true);
    });
  });

  test('Keeps false after a reload for boolean settings without default', () => {
    store.dispatch(restoreBaseSettings({ shouldStoreSettingsInSyncBackend: false }));
    store.dispatch(setShouldTapTodoToAdvance(true));
    subscribeToChanges(store)();
    store.dispatch(setShouldTapTodoToAdvance(false));
    subscribeToChanges(store)();
    expect(readInitialState().base.get('shouldTapTodoToAdvance')).toBe(false);
  });

  describe('interface and gesture preferences', () => {
    test('defaults to Modern and the Organice One Dark palette with gestures off', () => {
      localStorage.clear();
      const initialBase = readInitialState().base;

      expect(initialBase.get('visualStyle')).toBe('Modern');
      expect(initialBase.get('theme')).toBe('One Dark (Organice)');
      expect(initialBase.get('enableHeaderSwipeActions')).toBe(false);
      expect(initialBase.get('enableHeaderDragReordering')).toBe(false);
    });

    test('persists style, theme, and enabled gesture preferences', () => {
      store.dispatch(restoreBaseSettings({ shouldStoreSettingsInSyncBackend: false }));
      store.dispatch(setVisualStyle('Legacy'));
      store.dispatch(setTheme('Solarized'));
      store.dispatch(setEnableHeaderSwipeActions(true));
      store.dispatch(setEnableHeaderDragReordering(true));
      subscribeToChanges(store)();

      const restoredBase = readInitialState().base;
      expect(restoredBase.get('visualStyle')).toBe('Legacy');
      expect(restoredBase.get('theme')).toBe('Solarized');
      expect(restoredBase.get('enableHeaderSwipeActions')).toBe(true);
      expect(restoredBase.get('enableHeaderDragReordering')).toBe(true);
    });
  });
});
