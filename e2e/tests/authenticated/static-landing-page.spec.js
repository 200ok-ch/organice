/* global __dirname */

import { readFileSync } from 'fs';
import { join } from 'path';
import { test, expect } from '@playwright/test';
import WebDAVMockHelper from '../../helpers/webdav-mock-helper';

// On https://organice.200ok.ch, Apache serves the static landing page of
// `site/` for `/` without a query string, and the app for everything else
// (`.htaccess`, tested by bin/test_htaccess.sh). These tests put a page with
// the real redirect script in the same place in front of the app.
const REDIRECT_SCRIPT = readFileSync(
  join(__dirname, '../../../site/assets/js/open_app.js'),
  'utf8'
);
const LANDING_PAGE = `<!DOCTYPE html><html><head><script>${REDIRECT_SCRIPT}</script></head>
<body><h1>Static landing page</h1><a href="/sign_in">Sign in</a></body></html>`;

test.describe('Static landing page in front of the app', () => {
  let landingPage;
  let fileBrowser;

  test.beforeEach(async ({ page }) => {
    const webdavMock = new WebDAVMockHelper(page);
    await webdavMock.setupMocks();
    webdavMock.addMockFile('/test.org', '* Header\n');
    await page.route(
      (url) => url.pathname === '/' && !url.search,
      (route) => route.fulfill({ contentType: 'text/html', body: LANDING_PAGE })
    );
    landingPage = page.getByRole('heading', { name: 'Static landing page' });
    fileBrowser = page.locator('.file-browser-container');
  });

  const signIn = async (page) => {
    await page.goto('/sign_in');
    await page.click('a[href="#webdav"]');
    await page.fill('#input-webdav-url', 'https://example.com/webdav');
    await page.fill('#input-webdav-user', 'testuser');
    await page.fill('#input-webdav-password', 'testpass');
    await page.click('text=Sign-in');
    await expect(fileBrowser).toContainText('test.org');
  };

  test('signed-out visitors stay on the landing page', async ({ page }) => {
    await page.goto('/');
    await expect(landingPage).toBeVisible();
    await expect(page).toHaveURL('/');
  });

  test('signed-in users get to their files', async ({ page }) => {
    await signIn(page);
    await page.goto('/');
    await expect(fileBrowser).toContainText('test.org');
    await expect(landingPage).toHaveCount(0);
  });

  test('after signing out, `/` is the landing page again', async ({ page }) => {
    await signIn(page);
    await page.click('a[href="/settings"]');
    page.on('dialog', (dialog) => dialog.accept());
    await page.locator('button:has-text("Sign out")').click();
    // The running app shows its own welcome screen.
    await expect(page.getByTestId('welcome-sign-in')).toBeVisible();

    await page.reload();
    await expect(landingPage).toBeVisible();
  });

  test('a cancelled GitLab sign-in ends on the welcome screen', async ({ page }) => {
    await page.goto('/sign_in');
    // On the web, the service is stored before leaving for the login page.
    await page.evaluate(() => localStorage.setItem('authenticatedSyncService', 'GitLab'));
    await page.goto('/');
    await expect(page.getByTestId('welcome-sign-in')).toBeVisible();
  });

  test('the string "null" counts as signed out', async ({ page }) => {
    await page.goto('/sign_in');
    await page.evaluate(() => localStorage.setItem('authenticatedSyncService', 'null'));
    await page.goto('/');
    await expect(landingPage).toBeVisible();
  });
});
