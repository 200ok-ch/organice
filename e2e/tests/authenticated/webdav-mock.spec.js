/* global Buffer */

import { test, expect } from '@playwright/test';
import WebDAVMockHelper from '../../helpers/webdav-mock-helper';

// Sample org file content for testing
const SAMPLE_ORG_CONTENT = `* Sample File
** TODO Some task
   SCHEDULED: <2026-01-09 Thu>
** DONE Another task
   CLOSED: [2026-01-09 Fri]
* Notes
  Some notes here
`;

// Default credentials for testing
const DEFAULT_CREDENTIALS = {
  url: 'https://example.com/webdav',
  username: 'testuser',
  password: 'testpass',
};

test.describe('WebDAV Mock Tests', () => {
  let webdavMock;

  // Set up fresh mocks for each test
  test.beforeEach(async ({ page }) => {
    webdavMock = new WebDAVMockHelper(page);
    await webdavMock.setupMocks();
    webdavMock.addMockFile('/test.org', SAMPLE_ORG_CONTENT);
  });

  // Clean up after each test to prevent state leakage
  test.afterEach(async ({ page }) => {
    if (webdavMock) {
      await webdavMock.clearAllRoutes();
      webdavMock.clearMockFiles();
    }
    // Clear storage state for test isolation
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
  });

  // Helper to sign in via localStorage
  // Sets localStorage, then reloads the page to apply authentication
  async function signInViaLocalStorage(page) {
    await page.goto('/');

    // Set localStorage directly
    await page.evaluate(({ url, username, password }) => {
      localStorage.setItem('authenticatedSyncService', 'WebDAV');
      localStorage.setItem('webdavEndpoint', url);
      localStorage.setItem('webdavUsername', username);
      localStorage.setItem('webdavPassword', password);
    }, DEFAULT_CREDENTIALS);

    // Reload to apply the authentication
    // Use 'load' instead of 'networkidle' for CI reliability
    await page.reload({ waitUntil: 'load' });

    // The file listing appears once authentication succeeded
    await expect(page.locator('.file-browser-container')).toContainText('test.org');
  }

  test.describe('Authentication', () => {
    test('1. should sign in via UI', async ({ page }) => {
      // Note: mocks are already set up in beforeEach
      // Navigate to the sign-in page first
      await page.goto('/sign_in');
      await page.click('a[href="#webdav"]');
      await page.waitForSelector('#webdavLogin', { state: 'visible' });

      await page.fill('#input-webdav-url', DEFAULT_CREDENTIALS.url);
      await page.fill('#input-webdav-user', DEFAULT_CREDENTIALS.username);
      await page.fill('#input-webdav-password', DEFAULT_CREDENTIALS.password);

      await page.click('text=Sign-in');

      // Wait for file browser to appear (sync should complete)
      await expect(page.locator('.file-browser-container')).toBeVisible({
        timeout: 15000,
      });
    });

    test('2. should sign in via localStorage (direct)', async ({ page }) => {
      await signInViaLocalStorage(page);

      // Verify file browser is visible
      await expect(page.locator('.file-browser-container')).toBeVisible();
    });

    test('6. should sign out', async ({ page }) => {
      await signInViaLocalStorage(page);
      await expect(page.locator('.file-browser-container')).toBeVisible();

      // Navigate to settings (where sign out button is)
      await page.click('a[href="/settings"]');
      await page.waitForSelector('.settings-container', { state: 'visible' });

      // Set up dialog handler BEFORE clicking sign out
      page.on('dialog', (dialog) => dialog.accept());

      // Click sign out
      const signOutButton = page.locator('button:has-text("Sign out")');
      await signOutButton.click();

      // Verify we're back on the landing page
      await expect(page).toHaveURL('/', { timeout: 10000 });
      await expect(page.locator('.file-browser-container')).not.toBeVisible();
    });
  });

  test('renders a relative image file link through WebDAV', async ({ page }) => {
    let imageRequests = 0;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname.endsWith('/webdav/notes/images/example.svg')) {
        imageRequests += 1;
      }
    });
    const imageOrg = `* Image
[[file:images/example.svg][WebDAV image]]
[[file:images/example.svg]]
`;
    const imageSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#287a70"/></svg>';
    webdavMock.addMockFile('/notes/image.org', imageOrg);
    webdavMock.addMockFile('/notes/images/example.svg', Buffer.from(imageSvg));

    await signInViaLocalStorage(page);
    await page.goto('/file/notes/image.org');
    await page.locator('.title-line-text', { hasText: 'Image' }).click();

    const image = page.getByRole('img', { name: 'WebDAV image' });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBe(24);
    await expect.poll(() => imageRequests).toBe(1);

    await page.getByRole('link', { name: 'File browser' }).click();
    await expect(page.locator('.file-browser-container')).toBeVisible();
    await page.click('text=image.org');
    await expect(page.locator('.org-file-container')).toBeVisible();
    const reloadedImage = page.getByRole('img', { name: 'WebDAV image' });
    if (!(await reloadedImage.isVisible())) {
      await page.locator('.header').filter({ hasText: 'Image' }).first().click();
    }
    await expect(reloadedImage).toBeVisible();
    await expect.poll(() => reloadedImage.evaluate((element) => element.naturalWidth)).toBe(24);
    expect(imageRequests).toBe(1);

    const untitledImageResizeHandle = page.getByRole('button', {
      name: /^Resize image: \[file:images\/example\.svg\];/,
    });
    await untitledImageResizeHandle.click();
    const pathTextToggle = page.getByRole('button', {
      name: 'Show image: [file:images/example.svg]',
    });
    await expect(pathTextToggle).toHaveText('[file:images/example.svg]');
  });

  test('uploads images beside the Org file and inserts links in title and body', async ({
    page,
  }) => {
    const orgContent = '* Heading\nBody text\n';
    const oldImage =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle cx="6" cy="6" r="5" fill="#999"/></svg>';
    const newImage =
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7" fill="#287a70"/></svg>';
    webdavMock.addMockFile('/notes/image.org', orgContent);
    webdavMock.addMockFile('/notes/photo test.svg', oldImage);

    await signInViaLocalStorage(page);
    await page.goto('/file/notes/image.org');
    await page.locator('.title-line-text', { hasText: 'Heading' }).click();
    await page.getByTestId('modern-edit-description').click();

    const buttonAppearance = (button) =>
      button.evaluate((element) => {
        const style = window.getComputedStyle(element);
        return {
          backgroundColor: style.backgroundColor,
          border: style.border,
          color: style.color,
          fontFamily: style.fontFamily,
          fontSize: style.fontSize,
          minHeight: style.minHeight,
          padding: style.padding,
        };
      });
    await expect(page.getByRole('button', { name: 'Add image' })).toBeVisible();
    expect(await buttonAppearance(page.getByRole('button', { name: 'Add image' }))).toEqual(
      await buttonAppearance(page.getByRole('button', { name: 'Insert timestamp' }))
    );

    const description = page.getByTestId('description-textarea');
    await description.evaluate((textarea) => {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    });
    await page.getByTestId('add-image-description').click();
    await page.getByTestId('image-file-input').setInputFiles({
      name: 'photo test.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(newImage),
    });
    const bodyLinkText = page.getByTestId('image-attachment-link-text');
    await expect(bodyLinkText).toHaveValue('photo test.svg');
    await bodyLinkText.fill('Body diagram');
    await page.getByTestId('insert-image-confirm').click();

    await expect(description).toHaveValue(
      'Body text\n[[file:photo%20test%20(2).svg][Body diagram]]'
    );
    await page
      .locator('[data-testid="drawer-outer-container"]')
      .click({ position: { x: 5, y: 5 } });
    await expect(page.locator('[data-testid="drawer-outer-container"]')).not.toBeVisible();
    await expect
      .poll(() => webdavMock.mockFiles.get('/notes/image.org'))
      .toContain('[[file:photo%20test%20(2).svg][Body diagram]]');
    expect(webdavMock.mockFiles.get('/notes/photo test.svg')).toBe(oldImage);
    expect(webdavMock.mockFiles.get('/notes/photo test (2).svg')).toBe(newImage);

    const bodyImage = page.getByRole('img', { name: 'Body diagram' });
    await expect(bodyImage).toBeVisible();
    await expect.poll(() => bodyImage.evaluate((element) => element.naturalWidth)).toBe(16);

    await page.locator('.title-line-text', { hasText: 'Heading' }).click();
    await page.getByTestId('modern-edit-title').click();
    await page.getByTestId('add-image-title').click();
    await page.getByTestId('image-file-input').setInputFiles({
      name: 'title diagram.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(newImage),
    });
    const titleLinkText = page.getByTestId('image-attachment-link-text');
    await expect(titleLinkText).toHaveValue('title diagram.svg');
    await titleLinkText.fill('Title diagram');
    await page.getByTestId('insert-image-confirm').click();

    const title = page.getByTestId('titleLineInput');
    await expect(title).toHaveValue('Heading[[file:title%20diagram.svg][Title diagram]]');
    await title.press('Enter');
    await expect(page.locator('[data-testid="drawer-outer-container"]')).not.toBeVisible();
    await expect(page.getByRole('img', { name: 'Title diagram' })).toBeVisible();
    await expect.poll(() => webdavMock.mockFiles.get('/notes/title diagram.svg')).toBe(newImage);
  });

  test.describe('Settings', () => {
    test('persists interface style and independent header gesture preferences', async ({
      page,
    }) => {
      await signInViaLocalStorage(page);
      await page.click('a[href="/settings"]');
      await expect(page.getByTestId('setting-visual-style')).toBeVisible();

      const visualStyleSetting = page.getByTestId('setting-visual-style');
      await expect(visualStyleSetting.locator('.tab-buttons__btn--selected')).toHaveText('Modern');

      const swipeSetting = page.getByTestId('setting-header-swipe-actions');
      const dragSetting = page.getByTestId('setting-header-drag-reordering');
      await expect(swipeSetting.locator('.switch')).toHaveCSS('width', '48px');
      await expect(swipeSetting.locator('.switch')).toHaveCSS('height', '28px');
      await expect(swipeSetting.locator('.switch__grabber')).toHaveCSS('width', '22px');
      await swipeSetting.locator('.switch').click();
      await dragSetting.locator('.switch').click();

      await expect
        .poll(() =>
          page.evaluate(() => ({
            visualStyle: localStorage.getItem('visualStyle'),
            swipe: localStorage.getItem('enableHeaderSwipeActions'),
            drag: localStorage.getItem('enableHeaderDragReordering'),
          }))
        )
        .toEqual({ visualStyle: 'Modern', swipe: 'true', drag: 'true' });

      const expectedModernColor = await page.evaluate(() => {
        const probe = document.createElement('span');
        probe.style.backgroundColor = 'var(--blue)';
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      });
      await expect(swipeSetting.locator('.switch')).toHaveCSS(
        'background-color',
        expectedModernColor
      );

      await visualStyleSetting.getByText('Legacy').click();
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('visualStyle')))
        .toBe('Legacy');

      await page.reload({ waitUntil: 'load' });
      await expect(
        page.getByTestId('setting-visual-style').locator('.tab-buttons__btn--selected')
      ).toHaveText('Legacy');
      await expect(page.getByTestId('setting-header-swipe-actions').locator('.switch')).toHaveCSS(
        'background-color',
        'rgb(238, 232, 213)'
      );
      await expect(page.getByTestId('setting-header-drag-reordering').locator('.switch')).toHaveCSS(
        'background-color',
        'rgb(238, 232, 213)'
      );
      await expect(page.getByTestId('setting-header-swipe-actions').locator('.switch')).toHaveCSS(
        'width',
        '90px'
      );
      await expect(
        page.getByTestId('setting-header-swipe-actions').locator('.switch__grabber')
      ).toHaveCSS('width', '42px');
    });
  });

  test.describe('File Operations', () => {
    test('3. should display file listing', async ({ page }) => {
      await signInViaLocalStorage(page);

      // Wait for file browser to be visible
      await expect(page.locator('.file-browser-container')).toBeVisible();

      // Verify the sample file appears in the listing
      await expect(page.locator('text=test.org')).toBeVisible();
    });

    test('4. should open file from WebDAV', async ({ page }) => {
      await signInViaLocalStorage(page);

      // Wait for file browser
      await expect(page.locator('.file-browser-container')).toBeVisible();

      // Click on the test file
      await page.click('text=test.org');

      // Wait for org file container to appear
      await expect(page.locator('.org-file-container')).toBeVisible({
        timeout: 20000,
      });

      // Verify content is loaded - top level headers should be visible
      await expect(page.locator('text=Sample File')).toBeVisible();
      await expect(page.locator('text=Notes')).toBeVisible();

      // Expand "Sample File" to show nested headers
      const sampleFileHeader = page.locator('.header').filter({ hasText: 'Sample File' }).first();
      await sampleFileHeader.click();

      // Now nested headers should be visible
      await expect(page.locator('text=Some task')).toBeVisible();
    });

    test('5. should save file changes', async ({ page }) => {
      await signInViaLocalStorage(page);

      // Wait for file browser and click on test file
      await expect(page.locator('.file-browser-container')).toBeVisible();
      await page.click('text=test.org');

      // Wait for org file to load
      await expect(page.locator('.org-file-container')).toBeVisible({
        timeout: 10000,
      });

      // Click on a header to select it
      const header = page.locator('.header').filter({ hasText: 'Sample File' }).first();
      await header.click();

      // Modern keeps title editing in the global bottom toolbar.
      await expect(page.getByTestId('modern-edit-title')).not.toHaveClass(/btn--disabled/);
      await page.getByTestId('modern-edit-title').click();

      // Wait for title editor modal
      await expect(page.locator('.drawer-modal__title:has-text("Edit title")')).toBeVisible();

      // Change the title
      const titleInput = page.locator('[data-testid="titleLineInput"]');
      await titleInput.fill('* Modified Sample File');
      await titleInput.press('Enter'); // Press Enter to save

      // Wait for drawer to close (save happened)
      await expect(page.locator('[data-testid="drawer-outer-container"]')).not.toBeVisible();

      // Verify the title was changed in the UI
      await expect(page.locator('text=Modified Sample File')).toBeVisible();

      // The change is pushed to the server, after a backup of the original
      await expect
        .poll(() => webdavMock.mockFiles.get('/test.org'))
        .toContain('* Modified Sample File');
      expect(webdavMock.mockFiles.get('/test.org.organice-bak')).toBe(SAMPLE_ORG_CONTENT);
    });
  });

  test.describe('Error Handling', () => {
    test('7. should handle auth failure', async ({ page }) => {
      // Clear the default mocks first
      await webdavMock.clearAllRoutes();

      // Set up mock to return 401 for auth check
      await page.route('**/webdav/**', async (route) => {
        await route.fulfill({
          status: 401,
          body: 'Unauthorized',
        });
      });

      // Try to sign in - this should fail
      await page.goto('/sign_in');
      await page.click('a[href="#webdav"]');
      await page.waitForSelector('#webdavLogin', { state: 'visible' });

      await page.fill('#input-webdav-url', DEFAULT_CREDENTIALS.url);
      await page.fill('#input-webdav-user', 'wronguser');
      await page.fill('#input-webdav-password', 'wrongpass');
      await page.click('text=Sign-in');

      // A rejected login signs out again and returns to the landing page
      await expect(page.getByTestId('landing-sign-in-hero')).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('authenticatedSyncService')))
        .toBeNull();
      await expect(page.locator('.file-browser-container')).toHaveCount(0);
    });

    test('8. should handle network errors', async ({ page }) => {
      await signInViaLocalStorage(page);
      await expect(page.locator('.file-browser-container')).toBeVisible();

      // Now override the route to fail
      await webdavMock.clearAllRoutes();
      await page.route('**/webdav/**', async (route) => {
        await route.abort('failed');
      });

      // Opening a file now fails with an error message instead of a crash
      await page.click('text=test.org');
      await expect(page.getByText('Could not load /test.org: Error: Network Error')).toBeVisible();
    });
  });
});
