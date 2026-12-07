import { App } from '@capacitor/app';
import { debounce } from 'lodash';

import { isNativeApp } from './native_app';
import {
  cancelAllNotifications,
  hasNotificationPermission,
  syncNotifications,
} from './native_notifications';
import { planNotifications } from './notification_planner';
import { STATIC_FILE_PREFIX } from './org_utils';

const REBUILD_DELAY_MS = 2000;

const notificationInputs = (state) => [
  state.org.present.get('files'),
  state.org.present.get('fileSettings'),
  state.base.get('shouldNotify'),
  state.base.get('notificationDigestTime'),
  state.base.get('notificationLeadMinutes'),
];

// The static files (sample, changelog) are always loaded. Before the
// Org files arrive, a plan would cancel all pending notifications.
const hasOrgFiles = (files) => files.keySeq().some((path) => !path.startsWith(STATIC_FILE_PREFIX));

export const updateNotifications = async (state, now = new Date()) => {
  if (!state.base.get('shouldNotify')) return cancelAllNotifications();

  const files = state.org.present.get('files');
  if (!hasOrgFiles(files)) return;
  // Settings synced from another device may turn notifications on
  // where they have not been allowed.
  if (!(await hasNotificationPermission())) return;

  const plan = planNotifications({
    files,
    fileSettings: state.org.present.get('fileSettings'),
    now,
    digestTime: state.base.get('notificationDigestTime'),
    leadMinutes: state.base.get('notificationLeadMinutes').toArray(),
  });
  return syncNotifications(plan);
};

// Keeps the scheduled notifications in line with the Org files and the
// notification settings. Also replans when the app returns to the
// foreground, so that the planned days move forward, and right away
// when it goes to the background, where timers do not run.
export const scheduleNotificationsOnChanges = (store) => {
  if (!isNativeApp()) return;

  const rebuild = debounce(() => updateNotifications(store.getState()), REBUILD_DELAY_MS);
  let previousInputs = [];
  store.subscribe(() => {
    const inputs = notificationInputs(store.getState());
    if (inputs.some((input, index) => input !== previousInputs[index])) {
      previousInputs = inputs;
      rebuild();
    }
  });
  App.addListener('resume', rebuild);
  App.addListener('pause', () => rebuild.flush());
  rebuild();
};
