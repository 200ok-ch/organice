import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';

import { setDisappearingLoadingMessage } from '../actions/base';
import { captureFromNative } from '../actions/org';
import { onNewNativeCapture, readNativeCaptures } from './native_captures';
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

// Resolves once no capture is pending, outside of the dispatch that
// cleared it: starting the next capture within the dispatch of the
// previous insert would put it into that insert's undo history.
const noPendingCapture = (store) =>
  new Promise((resolve) => {
    const hasPendingCapture = () => !!store.getState().org.present.get('pendingCapture');
    if (!hasPendingCapture()) return resolve();
    const unsubscribe = store.subscribe(() => {
      if (hasPendingCapture()) return;
      unsubscribe();
      setTimeout(resolve, 0);
    });
  });

// Captures from Siri and the Shortcuts app, stored natively until they
// have been inserted (ios/App/App/SiriCapture.swift). Each pass (on
// startup, on resume, when a capture arrives while the app is open and
// when the templates or the sign-in change) tries every stored capture,
// one at a time. A capture that fails stays stored for the next pass
// without blocking the ones after it, and only the first failure of a
// pass is shown.
export const listenForPendingCaptures = (store) => {
  if (!isNativeApp()) return;

  let isRunning = false;
  let isRerunRequested = false;
  const runPass = async () => {
    if (isRunning) {
      isRerunRequested = true;
      return;
    }
    isRunning = true;
    try {
      do {
        isRerunRequested = false;
        await noPendingCapture(store);
        const captures = await readNativeCaptures();
        let failure = null;
        for (const capture of captures) {
          await noPendingCapture(store);
          const captureFailure = store.dispatch(captureFromNative(capture));
          failure = failure || captureFailure;
        }
        // After the last insert, so that its messages do not hide the failure right away.
        await noPendingCapture(store);
        if (failure) store.dispatch(setDisappearingLoadingMessage(failure, 8000));
      } while (isRerunRequested);
    } catch (error) {
      console.error('Capturing from Siri failed', error);
    } finally {
      isRunning = false;
    }
  };

  const retryInputs = (state) => [
    state.capture.get('captureTemplates'),
    state.syncBackend.get('isAuthenticated'),
  ];
  let previousInputs = retryInputs(store.getState());
  store.subscribe(() => {
    const inputs = retryInputs(store.getState());
    if (inputs.some((input, index) => input !== previousInputs[index])) {
      previousInputs = inputs;
      runPass();
    }
  });
  onNewNativeCapture(runPass);
  App.addListener('resume', runPass);
  runPass();
};
