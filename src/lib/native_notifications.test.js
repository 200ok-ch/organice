jest.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    cancelAll: jest.fn(),
    schedule: jest.fn(),
    checkPermissions: jest.fn(),
    requestPermissions: jest.fn(),
    addListener: jest.fn(),
  },
}));

const notificationAt = (title, at) => ({
  title,
  body: 'Scheduled now · 14:00',
  at,
  path: '/todo.org',
  rawTitle: title,
});

const PLAN = [
  { title: 'Today: 1 scheduled', body: 'Water plants', at: new Date(2026, 11, 8, 8, 0) },
  notificationAt('Call Bob', new Date(2026, 11, 8, 14, 0)),
];

describe('native_notifications', () => {
  let LocalNotifications;
  let notifications;

  // A fresh module per test: the wrapper remembers the applied plan.
  beforeEach(() => {
    jest.resetModules();
    ({ LocalNotifications } = require('@capacitor/local-notifications'));
    LocalNotifications.cancelAll.mockResolvedValue();
    LocalNotifications.schedule.mockResolvedValue({ notifications: [] });
    LocalNotifications.checkPermissions.mockResolvedValue({ display: 'granted' });
    LocalNotifications.requestPermissions.mockResolvedValue({ display: 'denied' });
    LocalNotifications.addListener.mockResolvedValue({ remove: jest.fn() });
    notifications = require('./native_notifications');
  });
  afterEach(() => jest.restoreAllMocks());

  const mockNativeApp = () =>
    jest.spyOn(require('@capacitor/core').Capacitor, 'isNativePlatform').mockReturnValue(true);

  describe('on the web', () => {
    test('does nothing', async () => {
      await notifications.syncNotifications(PLAN);
      await notifications.cancelAllNotifications();
      expect(await notifications.hasNotificationPermission()).toBe(false);
      expect(await notifications.getNotificationPermission()).toBeNull();
      expect(await notifications.requestNotificationPermission()).toBe(false);
      notifications.listenForNotificationTaps(jest.fn())();

      Object.values(LocalNotifications).forEach((method) => expect(method).not.toHaveBeenCalled());
    });
  });

  describe('in the native app', () => {
    beforeEach(mockNativeApp);

    test('cancels the pending notifications, then schedules the plan', async () => {
      await notifications.syncNotifications(PLAN);

      expect(LocalNotifications.cancelAll).toHaveBeenCalledTimes(1);
      expect(LocalNotifications.schedule).toHaveBeenCalledWith({
        notifications: [
          {
            id: 1,
            title: 'Today: 1 scheduled',
            body: 'Water plants',
            schedule: { at: PLAN[0].at },
            extra: {},
          },
          {
            id: 2,
            title: 'Call Bob',
            body: 'Scheduled now · 14:00',
            schedule: { at: PLAN[1].at },
            extra: { path: '/todo.org', rawTitle: 'Call Bob' },
          },
        ],
      });
      expect(LocalNotifications.cancelAll.mock.invocationCallOrder[0]).toBeLessThan(
        LocalNotifications.schedule.mock.invocationCallOrder[0]
      );
    });

    test('does not apply an unchanged plan again', async () => {
      await notifications.syncNotifications(PLAN);
      await notifications.syncNotifications([...PLAN]);
      expect(LocalNotifications.cancelAll).toHaveBeenCalledTimes(1);
      expect(LocalNotifications.schedule).toHaveBeenCalledTimes(1);

      await notifications.syncNotifications(PLAN.slice(1));
      expect(LocalNotifications.cancelAll).toHaveBeenCalledTimes(2);
      expect(LocalNotifications.schedule).toHaveBeenCalledTimes(2);
    });

    test('applies the plan again after it failed', async () => {
      LocalNotifications.schedule.mockRejectedValueOnce(new Error('denied'));
      jest.spyOn(console, 'warn').mockImplementation(() => {});

      await notifications.syncNotifications(PLAN);
      await notifications.syncNotifications(PLAN);
      expect(LocalNotifications.schedule).toHaveBeenCalledTimes(2);
    });

    test('cancels all notifications without scheduling any', async () => {
      await notifications.syncNotifications(PLAN);
      await notifications.cancelAllNotifications();
      expect(LocalNotifications.cancelAll).toHaveBeenCalledTimes(2);
      expect(LocalNotifications.schedule).toHaveBeenCalledTimes(1);
    });

    test('reports the permission', async () => {
      expect(await notifications.hasNotificationPermission()).toBe(true);
      expect(await notifications.getNotificationPermission()).toEqual('granted');
      expect(await notifications.requestNotificationPermission()).toBe(false);
    });

    test('passes the target of a tapped notification on', () => {
      const onTap = jest.fn();
      notifications.listenForNotificationTaps(onTap);
      const [eventName, listener] = LocalNotifications.addListener.mock.calls[0];
      expect(eventName).toEqual('localNotificationActionPerformed');

      listener({ actionId: 'dismiss', notification: { extra: { path: '/a.org' } } });
      listener({ actionId: 'tap', notification: { extra: { path: '/a.org', rawTitle: 'A' } } });
      expect(onTap).toHaveBeenCalledTimes(1);
      expect(onTap).toHaveBeenCalledWith({ path: '/a.org', rawTitle: 'A' });
    });
  });
});
