import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';

import parseQueryString from '../util/parse_query_string';
import { persistField } from '../util/settings_persister';

// Must match the URL scheme in ios/App/App/Info.plist and a redirect
// URI registered for the Dropbox app.
export const NATIVE_OAUTH_REDIRECT_URI = 'ch.200ok.organice.dev://oauth';

export const isNativeApp = () => Capacitor.isNativePlatform();

export const dropboxRedirectUri = () =>
  isNativeApp() ? NATIVE_OAUTH_REDIRECT_URI : window.location.origin + '/';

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

export const listenForDropboxRedirect = () => {
  if (!isNativeApp()) return;
  App.addListener('appUrlOpen', ({ url }) => {
    if (!url.startsWith(NATIVE_OAUTH_REDIRECT_URI)) return;
    // Rejects when no in-app browser is open (fallback 1, or a URL opened from outside).
    Browser.close().catch(() => {});
    const query = queryOfRedirect(url);
    // Denied or cancelled: stay on the sign-in page.
    if (!parseQueryString(query).code) return;
    persistField('authenticatedSyncService', 'Dropbox');
    window.location.replace('/' + query);
  });
};
