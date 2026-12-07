import { Map, List } from 'immutable';

import { parseOrg } from './parse_org';
import { updateNotifications } from './notification_scheduler';
import {
  cancelAllNotifications,
  hasNotificationPermission,
  syncNotifications,
} from './native_notifications';

jest.mock('./native_notifications', () => ({
  cancelAllNotifications: jest.fn(),
  hasNotificationPermission: jest.fn(),
  syncNotifications: jest.fn(),
}));

const NOW = new Date(2026, 11, 7, 7, 0);

const stateWith = ({ shouldNotify = true, files }) => ({
  base: Map({
    shouldNotify,
    notificationDigestTime: '08:00',
    notificationLeadMinutes: List([10]),
  }),
  org: { present: Map({ files, fileSettings: List() }) },
});

const sampleFile = parseOrg('* Sample\n');
const todoFile = parseOrg('* TODO Call\n  SCHEDULED: <2026-12-07 Mon 14:00>\n');

describe('updateNotifications', () => {
  beforeEach(() => hasNotificationPermission.mockResolvedValue(true));

  test('schedules the plan of the loaded files', async () => {
    await updateNotifications(stateWith({ files: Map({ '/todo.org': todoFile }) }), NOW);
    const [plan] = syncNotifications.mock.calls[0];
    expect(plan.slice(0, 2)).toEqual([
      expect.objectContaining({ body: 'Scheduled in 10 min · 14:00' }),
      expect.objectContaining({ body: 'Scheduled now · 14:00' }),
    ]);
  });

  test('cancels all notifications when they are turned off', async () => {
    const files = Map({ '/todo.org': todoFile });
    await updateNotifications(stateWith({ shouldNotify: false, files }), NOW);
    expect(cancelAllNotifications).toHaveBeenCalled();
    expect(syncNotifications).not.toHaveBeenCalled();
  });

  test('keeps the pending notifications before the Org files are loaded', async () => {
    const files = Map({ organice_internal_sample: sampleFile });
    await updateNotifications(stateWith({ files }), NOW);
    expect(syncNotifications).not.toHaveBeenCalled();
    expect(cancelAllNotifications).not.toHaveBeenCalled();
  });

  test('schedules nothing without permission', async () => {
    hasNotificationPermission.mockResolvedValue(false);
    await updateNotifications(stateWith({ files: Map({ '/todo.org': todoFile }) }), NOW);
    expect(syncNotifications).not.toHaveBeenCalled();
  });
});
