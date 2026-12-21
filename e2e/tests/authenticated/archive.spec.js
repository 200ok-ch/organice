import { test, expect } from '@playwright/test';
import WebDAVMockHelper from '../../helpers/webdav-mock-helper';
import { openSwipeActions, tap } from '../../helpers/gestures.js';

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

  // Opens the file and the header "Projects", so that "Write report" shows
  const openTodoFile = async (page) => {
    await page.reload({ waitUntil: 'load' });
    await expect(page).toHaveURL(/\/file\/todo\.org$/);
    await header(page, 'Projects').locator('.title-line-text').click();
    await expect(header(page, 'Write report')).toBeVisible();
  };

  const archiveButton = (page, title) =>
    header(page, title).getByRole('button', { name: 'Archive' });

  // Swipes the header left and taps Archive
  const swipeAndArchive = async (page, title) => {
    await openSwipeActions(page, header(page, title));
    await expect(archiveButton(page, title)).toBeVisible();
    await tap(archiveButton(page, title));
  };

  const remoteFile = (path) => () => webdavMock.mockFiles.get(path) || '';

  test('swiping left and tapping Archive moves the subtree into a new archive file', async ({
    page,
  }) => {
    await openTodoFile(page);

    await swipeAndArchive(page, 'Write report');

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

  test('swiping left and tapping Archive appends to an existing archive file', async ({ page }) => {
    webdavMock.addMockFile('/todo.org_archive', '* Archived before\n');
    await openTodoFile(page);

    await swipeAndArchive(page, 'Write report');

    await expect(header(page, 'Write report')).toHaveCount(0);
    await expect
      .poll(remoteFile('/todo.org_archive'))
      .toMatch(/^\* Archived before\n\n\* TODO Write report\n {2}:PROPERTIES:\n/);
    await expect.poll(remoteFile('/todo.org')).toEqual('* Projects :work:\n* Keep me\n');
  });

  test('undo puts the header back on the server, redo archives it again', async ({ page }) => {
    webdavMock.addMockFile('/todo.org_archive', '* Archived before\n');
    await openTodoFile(page);
    await swipeAndArchive(page, 'Write report');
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
    await openTodoFile(page);

    await swipeAndArchive(page, 'Write report');

    await expect(page.locator('.loading-indicator')).toContainText(
      'Not archived. Could not save /todo.org_archive'
    );
    await expect(header(page, 'Write report')).toBeVisible();
    // The row closes
    await expect(archiveButton(page, 'Write report')).toHaveCount(0);
    // Nothing changed, so nothing is pushed later either
    await page.waitForTimeout(1500);
    expect(remoteFile('/todo.org')()).toEqual(TODO_FILE);
    expect(remoteFile('/todo.org_archive')()).toEqual('* Archived before\n');
  });

  test('tapping refile opens the refile dialog and archives nothing', async ({ page }) => {
    await openTodoFile(page);
    await header(page, 'Write report').locator('.title-line-text').click();
    // Wait until the drawer of the header selected before has closed
    await expect(page.getByTestId('header-action-drawer')).toHaveCount(1);
    await expect(page.getByTestId('header-action-drawer')).toHaveAttribute('data-at-rest', 'true');

    await page
      .locator('.header-action-drawer__ff-click-catcher-container', {
        has: page.getByTestId('org-refile'),
      })
      .locator('.header-action-drawer__ff-click-catcher')
      .click();

    await expect(page.locator('.agenda__title', { hasText: 'Refile' })).toBeVisible();
    await expect(header(page, 'Write report')).toBeVisible();
    expect(webdavMock.mockFiles.has('/todo.org_archive')).toBe(false);
  });
});
