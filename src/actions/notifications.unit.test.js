import { Map } from 'immutable';

import { setShouldNotify } from './base';
import { signOut } from './sync_backend';
import { cancelAllNotifications, requestNotificationPermission } from '../lib/native_notifications';

jest.mock('../lib/native_notifications', () => ({
  cancelAllNotifications: jest.fn(),
  requestNotificationPermission: jest.fn(),
}));

describe('cancelling notifications', () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.restoreAllMocks());

  test('turning notifications off cancels them right away', async () => {
    const dispatch = jest.fn();
    const turningOff = setShouldNotify(false)(dispatch);
    expect(cancelAllNotifications).toHaveBeenCalledTimes(1);
    expect(await turningOff).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_SHOULD_NOTIFY', shouldNotify: false });
  });

  test('turning notifications on keeps them off when permission is denied', async () => {
    requestNotificationPermission.mockResolvedValue(false);
    const dispatch = jest.fn();
    expect(await setShouldNotify(true)(dispatch)).toBe(false);
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_SHOULD_NOTIFY', shouldNotify: false });
    expect(cancelAllNotifications).not.toHaveBeenCalled();
  });

  test('signing out cancels them', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    signOut()(jest.fn(), () => ({ syncBackend: Map() }));
    expect(cancelAllNotifications).toHaveBeenCalledTimes(1);
  });
});
