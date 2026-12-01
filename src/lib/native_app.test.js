import { Capacitor } from '@capacitor/core';

import { dropboxRedirectUri, queryOfRedirect, NATIVE_OAUTH_REDIRECT_URI } from './native_app';

describe('native_app', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('dropboxRedirectUri', () => {
    test('is the web origin in the browser', () => {
      expect(dropboxRedirectUri()).toEqual('http://localhost:3000/');
    });

    test('is the custom URL scheme in the native app', () => {
      jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
      expect(dropboxRedirectUri()).toEqual('ch.200ok.organice.dev://oauth');
      expect(dropboxRedirectUri()).toEqual(NATIVE_OAUTH_REDIRECT_URI);
    });
  });

  describe('queryOfRedirect', () => {
    test('returns the query including the question mark', () => {
      expect(queryOfRedirect('ch.200ok.organice.dev://oauth?code=abc&state=x')).toEqual(
        '?code=abc&state=x'
      );
    });

    test('returns an empty string without a query', () => {
      expect(queryOfRedirect('ch.200ok.organice.dev://oauth')).toEqual('');
    });
  });
});
