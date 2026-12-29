import { fromJS } from 'immutable';

import { syncOnBecomingVisible } from './initial_setup';
import { sync } from '../actions/org';

jest.mock('../actions/org', () => ({
  setPath: jest.fn(),
  sync: jest.fn(),
}));

let files = {};
const store = {
  dispatch: jest.fn(),
  getState: () => ({
    syncBackend: fromJS({ client: {} }),
    base: fromJS({ shouldSyncOnBecomingVisibile: true }),
    org: { present: fromJS({ path: '/todo.org', fileSettings: [], files }) },
  }),
};

const setHidden = (hidden) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('syncOnBecomingVisible', () => {
  beforeAll(() => syncOnBecomingVisible(store));
  beforeEach(() => {
    jest.useFakeTimers();
    sync.mockReset().mockReturnValue(() => {});
    files = {};
  });
  afterEach(() => jest.useRealTimers());

  it('syncs the open file when the page becomes visible', () => {
    setHidden(false);
    jest.advanceTimersByTime(1000);
    expect(sync).toHaveBeenCalledWith({ path: '/todo.org', shouldSuppressMessages: true });
  });

  it('also syncs loaded files with unsynced edits that are not open', () => {
    files = {
      '/todo.org': { isDirty: true },
      '/todo.org_archive': { isDirty: true },
      '/other.org': { isDirty: false },
      organice_internal_sample: { isDirty: true },
    };
    setHidden(false);
    jest.advanceTimersByTime(1000);
    expect(sync.mock.calls.map(([options]) => options.path)).toEqual([
      '/todo.org',
      '/todo.org_archive',
    ]);
  });

  it('does not sync when the page is hidden', () => {
    setHidden(true);
    jest.advanceTimersByTime(1000);
    expect(sync).not.toHaveBeenCalled();
  });

  it('drops a pending sync when the page is hidden again', () => {
    setHidden(false);
    setHidden(true);
    jest.advanceTimersByTime(1000);
    expect(sync).not.toHaveBeenCalled();
  });
});
