import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';

import { captureFromNative } from '../actions/org';
import parseQueryString from '../util/parse_query_string';
import { getPersistedField, persistField } from '../util/settings_persister';

// Must match the URL scheme in ios/App/App/Info.plist and a redirect
// URI registered for the Dropbox app and the GitLab application.
export const NATIVE_OAUTH_REDIRECT_URI = 'ch.200ok.organice.dev://oauth';

// The sync service whose login is in progress in the in-app browser.
export const PENDING_OAUTH_SERVICE_FIELD = 'pendingNativeOAuthService';

export const isNativeApp = () => Capacitor.isNativePlatform();

export const dropboxRedirectUri = () =>
  isNativeApp() ? NATIVE_OAUTH_REDIRECT_URI : window.location.origin + '/';

export const gitlabRedirectUri = () =>
  isNativeApp() ? NATIVE_OAUTH_REDIRECT_URI : window.location.origin;

// On the web, the service is persisted before leaving for the
// authorization server. In the native app, only once a code arrives
// (`listenForOAuthRedirect`), so that a cancelled login does not leave
// the app signed in without a token.
export const persistOAuthSignInStart = (service) => {
  if (isNativeApp()) {
    persistField(PENDING_OAUTH_SERVICE_FIELD, service);
  } else {
    persistField('authenticatedSyncService', service);
  }
};

// In the native app, navigating the web view away would leave the app.
export const openAuthorizationUrl = (url) => {
  if (isNativeApp()) {
    Browser.open({ url });
  } else {
    window.location.href = url;
  }
};

// '?code=...' of 'ch.200ok.organice.dev://oauth?code=...'
export const queryOfRedirect = (url) => (url.includes('?') ? url.slice(url.indexOf('?')) : '');

// Handles 'ch.200ok.organice.dev://oauth?...'. Returns the path to
// reload the app at, or null to stay on the sign-in page.
export const handleOAuthRedirect = (url) => {
  if (!url.startsWith(NATIVE_OAUTH_REDIRECT_URI)) return null;
  const service = getPersistedField(PENDING_OAUTH_SERVICE_FIELD, true);
  persistField(PENDING_OAUTH_SERVICE_FIELD, null);
  const query = queryOfRedirect(url);
  // Denied, or no login started from this app: stay on the sign-in page.
  if (!service || !parseQueryString(query).code) return null;
  persistField('authenticatedSyncService', service);
  // The startup code of the service (Dropbox client, GitLab in App.js)
  // exchanges the code, and checks `state` for GitLab.
  return '/' + query;
};

export const listenForOAuthRedirect = () => {
  if (!isNativeApp()) return;
  App.addListener('appUrlOpen', ({ url }) => {
    if (!url.startsWith(NATIVE_OAUTH_REDIRECT_URI)) return;
    // Rejects when no in-app browser is open (fallback 1, or a URL opened from outside).
    Browser.close().catch(() => {});
    const path = handleOAuthRedirect(url);
    if (path) window.location.replace(path);
  });
};

// Captures from Siri and the Shortcuts app, stored natively until the
// web view drains them (ios/App/App/SiriCapture.swift). One capture at a
// time: the next one waits until the previous pending capture is
// inserted, so that queued captures do not overwrite each other.
export const listenForPendingCaptures = (store) => {
  if (!isNativeApp()) return;

  const PendingCapture = registerPlugin('PendingCapture');
  const queue = [];
  const dispatchNext = () => {
    if (queue.length === 0 || store.getState().org.present.get('pendingCapture')) return;
    store.dispatch(captureFromNative(queue.shift()));
  };
  const drain = () =>
    PendingCapture.drain()
      .then(({ captures }) => {
        queue.push(...captures);
        dispatchNext();
      })
      .catch((error) => console.error('Draining pending captures failed', error));

  store.subscribe(dispatchNext);
  PendingCapture.addListener('pendingCapture', drain);
  App.addListener('resume', drain);
  drain();
};
