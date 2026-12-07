import { LocalNotifications } from '@capacitor/local-notifications';

import { isNativeApp } from './native_app';

const isGranted = ({ display }) => display === 'granted';

export const requestNotificationPermission = async () =>
  isNativeApp() && isGranted(await LocalNotifications.requestPermissions());

// 'granted', 'denied' or 'prompt' (not asked yet); null outside the
// native app.
export const getNotificationPermission = async () =>
  isNativeApp() ? (await LocalNotifications.checkPermissions()).display : null;

export const hasNotificationPermission = async () =>
  (await getNotificationPermission()) === 'granted';

// iOS only accepts property list values in `extra`, so leave out
// missing values instead of sending null.
const extraOf = ({ path, rawTitle }) => (path ? { path, rawTitle } : {});

const toLocalNotification = (notification, index) => ({
  id: index + 1,
  title: notification.title,
  body: notification.body,
  schedule: { at: notification.at },
  extra: extraOf(notification),
});

// The serialised plan that is scheduled on the device, null when unknown.
let appliedPlan = null;
// Applying a plan cancels and schedules in two steps: run one at a time.
let applying = Promise.resolve();

const applyPlan = async (plan) => {
  const serialisedPlan = JSON.stringify(plan);
  if (serialisedPlan === appliedPlan) return;
  await LocalNotifications.cancelAll();
  appliedPlan = null;
  if (plan.length > 0) {
    await LocalNotifications.schedule({ notifications: plan.map(toLocalNotification) });
  }
  appliedPlan = serialisedPlan;
};

// Replaces all pending notifications with the plan (see
// `planNotifications`). Does nothing when the plan is already scheduled.
export const syncNotifications = (plan) => {
  if (!isNativeApp()) return Promise.resolve();
  applying = applying
    .then(() => applyPlan(plan))
    .catch((error) => {
      console.warn('Could not schedule notifications', error);
    });
  return applying;
};

export const cancelAllNotifications = () => syncNotifications([]);

// Calls `onTap({ path, rawTitle })` when a notification is tapped. A tap
// that launched the app is delivered once a listener is registered.
// Returns a function that removes the listener.
export const listenForNotificationTaps = (onTap) => {
  if (!isNativeApp()) return () => {};
  const listener = LocalNotifications.addListener(
    'localNotificationActionPerformed',
    ({ actionId, notification }) => {
      if (actionId === 'tap') onTap(notification.extra || {});
    }
  );
  return () => listener.then((handle) => handle.remove());
};
