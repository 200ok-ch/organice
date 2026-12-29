import { test, expect } from '@playwright/test';
import AppHelper from '../../helpers/app-helper.js';

test.describe('Welcome screen', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await new AppHelper(page).waitForWelcomeReady();
  });

  test('opens the tutorial', async ({ page }) => {
    await page.getByTestId('welcome-tutorial').click();
    await expect(page).toHaveURL('/sample');
    await expect(page.locator('text=This is an actual org file')).toBeVisible();
  });

  test('opens the sign-in page and returns', async ({ page }) => {
    await page.getByTestId('welcome-sign-in').click();
    await expect(page).toHaveURL('/sign_in');
    await expect(page.getByText('organice syncs your files')).toBeVisible();
    await expect(page.getByRole('link', { name: 'WebDAV' })).toBeVisible();

    await page.getByText('Home').click();
    await expect(page.getByTestId('welcome-sign-in')).toBeVisible();
  });

  test('links to the privacy policy', async ({ page }) => {
    await expect(page.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute(
      'href',
      'https://organice.200ok.ch/privacy-policy.html'
    );
  });

  test('appears for unknown addresses and the start URL of the installed app', async ({ page }) => {
    for (const path of ['/index.html', '/does-not-exist', '/privacy-policy']) {
      await page.goto(path);
      await expect(page).toHaveURL('/');
      await expect(page.getByTestId('welcome-sign-in')).toBeVisible();
    }
  });
});
