import { test, expect } from '@playwright/test';
import FirefoxHelper from '../../helpers/firefox-helper.js';
import WebDAVMockHelper from '../../helpers/webdav-mock-helper';

const CREDENTIALS = {
  url: 'https://example.com/webdav',
  username: 'testuser',
  password: 'testpass',
};

const FILE_SETTINGS = [
  {
    id: 'main-file',
    path: '/a.org',
    defaultOnStartup: true,
    loadOnStartup: false,
    includeInRefile: true,
  },
  {
    id: 'refile-target',
    path: '/b.org',
    defaultOnStartup: false,
    loadOnStartup: true,
    includeInRefile: true,
  },
];

// Undo and redo are edits like any other: with live sync, the files they
// change are pushed again.
test.describe('Undo with live sync', () => {
  let webdavMock;

  test.beforeEach(async ({ page }) => {
    webdavMock = new WebDAVMockHelper(page);
    await webdavMock.setupMocks();
    webdavMock.addMockFile('/a.org', '* Task\n* Other\n');
    webdavMock.addMockFile('/b.org', '* Target\n');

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
    await expect(page.locator('.title-line-text', { hasText: 'Task' })).toBeVisible({
      timeout: 20000,
    });
  });

  test.afterEach(async ({ page }) => {
    await webdavMock.clearAllRoutes();
    webdavMock.clearMockFiles();
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
  });

  const remote = (path) => () => webdavMock.mockFiles.get(path);

  const select = async (page, title) => {
    await page.locator('.org-file-container .title-line-text', { hasText: title }).click();
    await expect(page.getByTestId('header-action-drawer')).toBeVisible();
  };

  test('pushes the content from before the edit', async ({ page }) => {
    await select(page, 'Task');
    await page.getByTitle('Show movement buttons').click();
    await page.getByTitle('Move header down').click();
    await expect.poll(remote('/a.org'), { timeout: 10000 }).toEqual('* Other\n* Task\n');

    await page.getByTitle('Undo').click();

    await expect.poll(remote('/a.org'), { timeout: 10000 }).toEqual('* Task\n* Other\n');
    await expect(page.getByText('Sync conflict')).toHaveCount(0);
  });

  test('restores both files of a refile', async ({ page }) => {
    await select(page, 'Task');
    await new FirefoxHelper(page).clickClickCatcherButton('org-refile');
    await page.getByTestId('drawer').locator('.title-line-text', { hasText: 'Target' }).click();
    await expect.poll(remote('/a.org'), { timeout: 10000 }).toEqual('* Other\n');
    await expect.poll(remote('/b.org'), { timeout: 10000 }).toEqual('* Target\n** Task\n');

    await page.getByTitle('Undo').click();

    await expect.poll(remote('/a.org'), { timeout: 10000 }).toEqual('* Task\n* Other\n');
    await expect.poll(remote('/b.org'), { timeout: 10000 }).toEqual('* Target\n');
    await expect(page.getByText('Sync conflict')).toHaveCount(0);
  });

  test('asks when the file was changed elsewhere, and starts the history again after a pull', async ({
    page,
  }) => {
    await select(page, 'Task');
    await page.getByTitle('Show movement buttons').click();
    await page.getByTitle('Move header down').click();
    await expect.poll(remote('/a.org'), { timeout: 10000 }).toEqual('* Other\n* Task\n');
    webdavMock.addMockFile('/a.org', '* Changed elsewhere\n');
    // organice sets the time of the last sync a few seconds ahead.
    webdavMock.lastModified.set('/a.org', new Date(Date.now() + 60000).toISOString());

    await page.getByTitle('Undo').click();

    await expect(page.getByText('Sync conflict')).toBeVisible({ timeout: 10000 });
    expect(remote('/a.org')()).toEqual('* Changed elsewhere\n');

    await page.getByRole('button', { name: 'Pull latest version from server' }).click();

    await expect(page.locator('.title-line-text', { hasText: 'Changed elsewhere' })).toBeVisible();
    await expect(page.getByTitle('Undo')).toHaveClass(/header-bar__actions__item--disabled/);
  });
});
