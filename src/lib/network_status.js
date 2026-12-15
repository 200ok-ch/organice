import { Network } from '@capacitor/network';

import { isNativeApp } from './native_app';

const READ_STATUS_TIMEOUT_MS = 1000;

// Is there a network connection? In the iOS app, `navigator.onLine` can be
// true in airplane mode, so iOS is asked instead. Never rejects and never
// keeps the app from starting: falls back to `navigator.onLine`.
export const readIsOnline = async () => {
  if (!isNativeApp()) return navigator.onLine;

  let timeout;
  try {
    const { connected } = await Promise.race([
      Network.getStatus(),
      new Promise((resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('Timed out')), READ_STATUS_TIMEOUT_MS);
      }),
    ]);
    return connected;
  } catch (error) {
    console.warn('Could not read the network status', error);
    return navigator.onLine;
  } finally {
    clearTimeout(timeout);
  }
};

// Calls `onChange` with the new status. It can be called repeatedly with
// the same status.
export const listenToNetworkStatus = (onChange) => {
  if (!isNativeApp()) {
    window.onoffline = () => onChange(false);
    window.ononline = () => onChange(true);
    return;
  }

  Network.addListener('networkStatusChange', ({ connected }) => onChange(connected))
    // The status may have changed before the listener was registered.
    .then(readIsOnline)
    .then(onChange)
    .catch((error) => console.warn('Could not listen to the network status', error));
};
