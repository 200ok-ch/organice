import { test, expect } from '@playwright/test';
import WebDAVMockHelper from '../../helpers/webdav-mock-helper';

const CREDENTIALS = {
  url: 'https://example.com/webdav',
  username: 'testuser',
  password: 'testpass',
};

const FILE_SETTINGS = [{ id: 'todo', path: '/todo.org', defaultOnStartup: true }];

const TODO_FILE = '* Projects :work:\n** TODO Write report\nSome text.\n*** Sub task\n* Keep me\n';

test.describe('Archiving', () => {
  let webdavMock;

  test.beforeEach(async ({ page }) => {
    // Archiving pushes a file only when it did not change remotely since
    // organice synced it.
    webdavMock = new WebDAVMockHelper(page);
    await webdavMock.setupMocks();
    webdavMock.addMockFile('/todo.org', TODO_FILE);

    await page.goto('/');
    await page.evaluate(
      ({ credentials, fileSettings }) => {
        localStorage.clear();
        localStorage.setItem('authenticatedSyncService', 'WebDAV');
        localStorage.setItem('webdavEndpoint', credentials.url);
        localStorage.setItem('webdavUsername', credentials.username);
        localStorage.setItem('webdavPassword', credentials.password);
        localStorage.setItem('fileSettings', JSON.stringify(fileSettings));
      },
      { credentials: CREDENTIALS, fileSettings: FILE_SETTINGS }
    );
  });

  test.afterEach(async ({ page }) => {
    await webdavMock.clearAllRoutes();
    webdavMock.clearMockFiles();
    await page.evaluate(() => localStorage.clear());
  });

  const header = (page, title) =>
    page
      .locator('.header')
      .filter({ has: page.locator('.title-line-text', { hasText: title }) })
      .first();

  const openTodoFileAndSelect = async (page, title) => {
    await page.reload({ waitUntil: 'load' });
    await expect(page).toHaveURL(/\/file\/todo\.org$/);
    await header(page, 'Projects').locator('.title-line-text').click();
    await header(page, title).locator('.title-line-text').click();
    // Wait until the drawer of the header selected before has closed
    await expect(page.getByTestId('header-action-drawer')).toHaveCount(1);
    await expect(header(page, title).getByTestId('header-action-drawer')).toBeVisible();
  };

  const refileIcon = (page) =>
    page
      .locator('.header-action-drawer__ff-click-catcher-container', {
        has: page.getByTestId('org-refile'),
      })
      .locator('.header-action-drawer__ff-click-catcher');

  const longPressRefile = async (page) => {
    const icon = refileIcon(page);
    // Keep the icon clear of the sticky header bar
    await icon.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    // Wait until no drawer moves anymore: if the icon moved away from under
    // the pointer, mouseleave would cancel the long-press
    await expect(page.getByTestId('header-action-drawer')).toHaveCount(1);
    await expect(page.getByTestId('header-action-drawer')).toHaveAttribute('data-at-rest', 'true');
    await icon.hover();
    await page.mouse.down();
    // Archiving starts after 600ms while the icon is still held
    await page.waitForTimeout(800);
    await page.mouse.up();
  };

  const remoteFile = (path) => () => webdavMock.mockFiles.get(path) || '';

  test('long-pressing refile archives the subtree into a new archive file', async ({ page }) => {
    await openTodoFileAndSelect(page, 'Write report');

    await longPressRefile(page);

    await expect(page.locator('.loading-indicator')).toContainText('Archived to /todo.org_archive');
    await expect(header(page, 'Write report')).toHaveCount(0);
    await expect(header(page, 'Keep me')).toBeVisible();
    await expect(page.locator('.agenda__title', { hasText: 'Refile' })).toHaveCount(0);

    await expect
      .poll(remoteFile('/todo.org_archive'))
      .toMatch(
        new RegExp(
          '^#    -\\*- mode: org -\\*-\\n\\n\\nArchived entries from file /todo\\.org\\n\\n\\n' +
            '\\* TODO Write report\\n' +
            '  :PROPERTIES:\\n' +
            '  :ARCHIVE_TIME: \\d{4}-\\d{2}-\\d{2} \\w{3} \\d{2}:\\d{2}\\n' +
            '  :ARCHIVE_FILE: /todo\\.org\\n' +
            '  :ARCHIVE_OLPATH: Projects\\n' +
            '  :ARCHIVE_CATEGORY: todo\\n' +
            '  :ARCHIVE_TODO: TODO\\n' +
            '  :ARCHIVE_ITAGS: work\\n' +
            '  :END:\\n' +
            'Some text.\\n' +
            '\\*\\* Sub task\\n$'
        )
      );
    await expect.poll(remoteFile('/todo.org')).toEqual('* Projects :work:\n* Keep me\n');
  });

  test('long-pressing refile appends to an existing archive file', async ({ page }) => {
    webdavMock.addMockFile('/todo.org_archive', '* Archived before\n');
    await openTodoFileAndSelect(page, 'Write report');

    await longPressRefile(page);

    await expect(header(page, 'Write report')).toHaveCount(0);
    await expect
      .poll(remoteFile('/todo.org_archive'))
      .toMatch(/^\* Archived before\n\n\* TODO Write report\n {2}:PROPERTIES:\n/);
    await expect.poll(remoteFile('/todo.org')).toEqual('* Projects :work:\n* Keep me\n');
  });

  test('undo puts the header back on the server, redo archives it again', async ({ page }) => {
    webdavMock.addMockFile('/todo.org_archive', '* Archived before\n');
    await openTodoFileAndSelect(page, 'Write report');
    await longPressRefile(page);
    await expect(header(page, 'Write report')).toHaveCount(0);
    await expect
      .poll(remoteFile('/todo.org_archive'))
      .toMatch(/^\* Archived before\n\n\* TODO Write report\n/);
    await expect.poll(remoteFile('/todo.org')).toEqual('* Projects :work:\n* Keep me\n');
    const archivedText = remoteFile('/todo.org_archive')();

    await page.getByTitle('Undo').click();

    await expect(header(page, 'Write report')).toBeVisible();
    await expect.poll(remoteFile('/todo.org'), { timeout: 10000 }).toEqual(TODO_FILE);
    await expect
      .poll(remoteFile('/todo.org_archive'), { timeout: 10000 })
      .toEqual('* Archived before\n');
    await expect(page.getByText('Sync conflict')).toHaveCount(0);

    await page.getByTitle('Redo').click();

    await expect(header(page, 'Write report')).toHaveCount(0);
    await expect
      .poll(remoteFile('/todo.org'), { timeout: 10000 })
      .toEqual('* Projects :work:\n* Keep me\n');
    await expect.poll(remoteFile('/todo.org_archive'), { timeout: 10000 }).toEqual(archivedText);
    await expect(page.getByText('Sync conflict')).toHaveCount(0);
  });

  test('leaves the header where it is when the archive file cannot be saved', async ({ page }) => {
    webdavMock.addMockFile('/todo.org_archive', '* Archived before\n');
    // Registered after the mock, so this route handles requests first
    await page.route(/\/todo\.org_archive$/, (route) =>
      route.request().method() === 'PUT'
        ? route.fulfill({ status: 507, body: 'Insufficient Storage' })
        : route.fallback()
    );
    await openTodoFileAndSelect(page, 'Write report');

    await longPressRefile(page);

    await expect(page.locator('.loading-indicator')).toContainText(
      'Not archived. Could not save /todo.org_archive'
    );
    await expect(header(page, 'Write report')).toBeVisible();
    // Nothing changed, so nothing is pushed later either
    await page.waitForTimeout(1500);
    expect(remoteFile('/todo.org')()).toEqual(TODO_FILE);
    expect(remoteFile('/todo.org_archive')()).toEqual('* Archived before\n');
  });

  test('tapping refile opens the refile dialog and archives nothing', async ({ page }) => {
    await openTodoFileAndSelect(page, 'Write report');

    await refileIcon(page).click();

    await expect(page.locator('.agenda__title', { hasText: 'Refile' })).toBeVisible();
    await expect(header(page, 'Write report')).toBeVisible();
    expect(webdavMock.mockFiles.has('/todo.org_archive')).toBe(false);
  });
});
