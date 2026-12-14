import { fromJS } from 'immutable';

import liveSync from './live_sync';
import { sync } from '../actions/org';
import { saveEditedFileDebounced } from '../util/file_persister';

jest.mock('../actions/org', () => ({ sync: jest.fn(() => 'sync') }));
jest.mock('../util/file_persister', () => ({ saveEditedFileDebounced: jest.fn() }));

const store = {
  dispatch: jest.fn(),
  getState: () => ({
    base: fromJS({ shouldLiveSync: true }),
    org: { present: fromJS({ path: '/todo.org', files: {} }) },
  }),
};

describe('live sync', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });
  afterEach(() => jest.useRealTimers());

  const run = (action) => {
    liveSync(store)(() => {})(action);
    jest.runAllTimers();
  };

  it('saves and syncs the file of a change', () => {
    run({ type: 'UPDATE_HEADER_TITLE', dirtying: true });

    expect(saveEditedFileDebounced).toHaveBeenCalledWith(
      store.getState,
      '/todo.org',
      expect.any(Function)
    );
    expect(sync).toHaveBeenCalledWith({ shouldSuppressMessages: true, path: '/todo.org' });
  });

  it('saves both files of an archived subtree but leaves the pushes to archiving', () => {
    run({
      type: 'ARCHIVE_SUBTREE',
      sourcePath: '/todo.org',
      targetPath: '/todo.org_archive',
      dirtying: true,
    });

    expect(saveEditedFileDebounced.mock.calls.map(([, path]) => path)).toEqual([
      '/todo.org',
      '/todo.org_archive',
    ]);
    expect(sync).not.toHaveBeenCalled();
  });
});
