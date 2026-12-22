import { test, expect } from '@playwright/test';
import WebDAVMockHelper from '../../helpers/webdav-mock-helper';

const CREDENTIALS = {
  url: 'https://example.com/webdav',
  username: 'testuser',
  password: 'testpass',
};

const FILE_SETTINGS = [{ id: 'main-file', path: '/a.org', defaultOnStartup: true }];

// The file changes on the server while organice has it open. organice
// must not overwrite the change without asking.
test.describe('Sync conflicts', () => {
  let webdavMock;

  test.beforeEach(async ({ page }) => {
    webdavMock = new WebDAVMockHelper(page);
    await webdavMock.setupMocks();
    webdavMock.addMockFile('/a.org', '* Task\n* Other\n');

    await page.goto('/');
    await page.evaluate(
      ({ credentials, fileSettings }) => {
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem('authenticatedSyncService', 'WebDAV');
        localStorage.setItem('webdavEndpoint', credentials.url);
        localStorage.setItem('webdavUsername', credentials.username);
        localStorage.setItem('webdavPassword', credentials.password);
        localStorage.setItem('fileSettings', JSON.stringify(fileSettings));
      },
      { credentials: CREDENTIALS, fileSettings: FILE_SETTINGS }
    );
    await page.reload({ waitUntil: 'load' });
    await expect(page).toHaveURL(/\/file\/a\.org$/);
    await expect(title(page, 'Task')).toBeVisible({ timeout: 20000 });
  });

  test.afterEach(async ({ page }) => {
    await webdavMock.clearAllRoutes();
    webdavMock.clearMockFiles();
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
  });

  const remote = () => webdavMock.mockFiles.get('/a.org');

  const title = (page, text) =>
    page.locator('.org-file-container .title-line-text', { hasText: text });

  // Live sync pushes this edit.
  const moveTaskDown = async (page) => {
    await title(page, 'Task').click();
    await page.getByTitle('Show movement buttons').click();
    await page.getByTitle('Move header down').click();
  };

  const expectConflict = (page) =>
    expect(page.getByText('Sync conflict')).toBeVisible({ timeout: 10000 });

  test('asks when the file changes right before the upload, and overwrites only then', async ({
    page,
  }) => {
    webdavMock.changeBeforeNextPut('/a.org', '* Changed elsewhere\n');

    await moveTaskDown(page);

    await expectConflict(page);
    expect(remote()).toEqual('* Changed elsewhere\n');

    await page.getByRole('button', { name: 'Overwrite server version' }).click();

    await expect.poll(remote, { timeout: 10000 }).toEqual('* Other\n* Task\n');
    await expect(page.getByText('Sync conflict')).toHaveCount(0);
  });

  test('asks again when the file changes once more before it is overwritten', async ({ page }) => {
    webdavMock.changeBeforeNextPut('/a.org', '* Changed elsewhere\n');
    await moveTaskDown(page);
    await expectConflict(page);

    webdavMock.addMockFile('/a.org', '* Changed again\n');
    const download = page.waitForResponse(
      (response) => response.request().method() === 'GET' && response.url().endsWith('/a.org')
    );
    await page.getByRole('button', { name: 'Overwrite server version' }).click();
    await download;

    await expectConflict(page);
    expect(remote()).toEqual('* Changed again\n');

    await page.getByRole('button', { name: 'Pull latest version from server' }).click();
    await expect(title(page, 'Changed again')).toBeVisible();
  });

  test('saves edits, and still asks after a change, when the server does not allow conditions', async ({
    page,
  }) => {
    const warnings = [];
    page.on('console', (message) => {
      if (/organice cannot use the header If-Match/.test(message.text())) {
        warnings.push(message.text());
      }
    });
    webdavMock.blockConditions = true;

    await moveTaskDown(page);

    await expect.poll(remote, { timeout: 10000 }).toEqual('* Other\n* Task\n');
    await expect(page.getByText('Sync conflict')).toHaveCount(0);
    expect(warnings).toHaveLength(1);

    webdavMock.addMockFile('/a.org', '* Changed elsewhere\n');
    await page.getByTitle('Move header up').click();

    await expectConflict(page);
    expect(remote()).toEqual('* Changed elsewhere\n');
  });
});
