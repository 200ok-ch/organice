import { fromJS } from 'immutable';

import { syncOnBecomingVisible } from './initial_setup';
import { sync } from '../actions/org';

jest.mock('../actions/org', () => ({
  setPath: jest.fn(),
  sync: jest.fn(),
}));

const store = {
  dispatch: jest.fn(),
  getState: () => ({
    syncBackend: fromJS({ client: {} }),
    base: fromJS({ shouldSyncOnBecomingVisibile: true }),
    org: { present: fromJS({ path: '/todo.org', fileSettings: [] }) },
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
  });
  afterEach(() => jest.useRealTimers());

  it('syncs the open file when the page becomes visible', () => {
    setHidden(false);
    jest.advanceTimersByTime(1000);
    expect(sync).toHaveBeenCalledWith({ path: '/todo.org', shouldSuppressMessages: true });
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
