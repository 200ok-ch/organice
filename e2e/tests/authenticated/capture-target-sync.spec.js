import { test, expect } from '@playwright/test';
import WebDAVMockHelper from '../../helpers/webdav-mock-helper';

const DEFAULT_CREDENTIALS = {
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
  },
  {
    id: 'startup-sync-target',
    path: '/b.org',
    defaultOnStartup: false,
    loadOnStartup: true,
  },
];

const CAPTURE_TEMPLATES = [
  {
    description: 'Inbox to B',
    headerPaths: ['Inbox'],
    iconName: 'inbox',
    id: 'inbox-to-b',
    isAvailableInAllOrgFiles: false,
    letter: '',
    file: '/b.org',
    orgFilesWhereAvailable: ['/a.org'],
    shouldPrepend: false,
    template: '* TODO %?',
  },
];

// Contents of the local copy of `path` in IndexedDB, or '' if none.
const readLocalCopy = (page, path) =>
  page.evaluate(
    (path) =>
      new Promise((resolve) => {
        const request = indexedDB.open('organice');
        request.onerror = () => resolve('');
        request.onsuccess = () => {
          const database = request.result;
          const get = database.transaction('files', 'readonly').objectStore('files').get(path);
          get.onsuccess = () => {
            database.close();
            resolve(get.result ? get.result.contents : '');
          };
          get.onerror = () => resolve('');
        };
      }),
    path
  );

test.describe('Capture target sync', () => {
  let webdavMock;

  test.beforeEach(async ({ page }) => {
    webdavMock = new WebDAVMockHelper(page);
    await webdavMock.setupMocks();
    webdavMock.addMockFile('/a.org', '* Main\n');
    webdavMock.addMockFile('/b.org', '* Inbox\n');
  });

  test.afterEach(async ({ page }) => {
    if (webdavMock) {
      await webdavMock.clearAllRoutes();
      webdavMock.clearMockFiles();
    }
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
  });

  const signInAndOpenMainFile = async (page) => {
    await page.goto('/');
    await page.evaluate(
      ({ credentials, fileSettings, captureTemplates }) => {
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem('authenticatedSyncService', 'WebDAV');
        localStorage.setItem('webdavEndpoint', credentials.url);
        localStorage.setItem('webdavUsername', credentials.username);
        localStorage.setItem('webdavPassword', credentials.password);
        localStorage.setItem('fileSettings', JSON.stringify(fileSettings));
        localStorage.setItem('captureTemplates', JSON.stringify(captureTemplates));
      },
      {
        credentials: DEFAULT_CREDENTIALS,
        fileSettings: FILE_SETTINGS,
        captureTemplates: CAPTURE_TEMPLATES,
      }
    );

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('.org-file-container')).toBeVisible({ timeout: 20000 });
    await expect(page).toHaveURL(/\/file\/a\.org$/);

    await expect.poll(() => readLocalCopy(page, '/b.org'), { timeout: 10000 }).toContain('* Inbox');
  };

  const captureUrl = () =>
    `/?${new URLSearchParams({
      captureTemplateName: 'Inbox to B',
      captureContent: 'Saved from capture',
      captureFile: '/a.org',
    })}`;

  test('saves capture entries into a startup-synced target file while viewing another file', async ({
    page,
  }) => {
    await signInAndOpenMainFile(page);

    const questions = [];
    page.on('dialog', async (dialog) => {
      questions.push(dialog.message());
      await dialog.accept();
    });

    await page.goto(captureUrl(), { waitUntil: 'load' });

    await expect(page.locator('.org-file-container')).toBeVisible({ timeout: 20000 });
    await expect
      .poll(() => readLocalCopy(page, '/b.org'), { timeout: 10000 })
      .toContain('Saved from capture');

    await expect
      .poll(() => webdavMock.mockFiles.get('/b.org') || '', { timeout: 10000 })
      .toContain('Saved from capture');
    expect(webdavMock.mockFiles.get('/a.org')).not.toContain('Saved from capture');

    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain('/b.org');
    expect(questions[0]).toContain('"Inbox to B"');
    expect(questions[0]).toContain('* TODO Saved from capture');
  });

  test('saves nothing when the capture from a link is cancelled', async ({ page }) => {
    await signInAndOpenMainFile(page);

    let asked = false;
    page.on('dialog', async (dialog) => {
      asked = true;
      await dialog.dismiss();
    });

    await page.goto(captureUrl(), { waitUntil: 'load' });

    await expect(page.getByText('Capture discarded')).toBeVisible({ timeout: 20000 });
    expect(asked).toBe(true);
    expect(await readLocalCopy(page, '/b.org')).not.toContain('Saved from capture');
    expect(webdavMock.mockFiles.get('/b.org')).not.toContain('Saved from capture');
    expect(webdavMock.mockFiles.get('/a.org')).not.toContain('Saved from capture');
  });
});
