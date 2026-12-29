/* eslint jest/expect-expect: ["warn", { "assertFunctionNames": ["expect", "expectSharedSubtree"] }] */

import { test, expect } from '../../fixtures.js';

// sample.org, "Editing headers" and "All icons in the header action bar".
test.describe('Header actions', () => {
  test('tapping the headerbar title deselects the header', async ({ sample }) => {
    await sample.select('Tables');
    await expect(sample.actionDrawer).toBeVisible();

    await sample.deselect();
    await expect(sample.actionDrawer).toHaveCount(0);
  });

  test('long-pressing plus duplicates the header and its subtree', async ({ page, sample }) => {
    await sample.expand('Actions', /^Moving headers/, 'A few of my favorite things');
    await sample.select('Text editors');
    const count = async (title) => (await sample.titles()).filter((t) => t === title).length;
    await expect.poll(() => count('Text editors')).toBe(1);
    await expect.poll(() => count('Emacs')).toBe(1);

    const plus = page.getByTestId('header-action-plus');
    // Keep the icon clear of the sticky header bar
    await plus.evaluate((icon) => icon.scrollIntoView({ block: 'center' }));
    // Wait until no drawer moves anymore: if the icon moved away from under
    // the pointer, mouseleave would cancel the long-press
    await expect(sample.actionDrawer).toHaveCount(1);
    await expect(sample.actionDrawer).toHaveAttribute('data-at-rest', 'true');
    // The click catcher overlays the icon, so hover that
    await page
      .locator('.header-action-drawer__ff-click-catcher-container', { has: plus })
      .locator('.header-action-drawer__ff-click-catcher')
      .hover();
    await page.mouse.down();
    // The header is duplicated after 600ms while the icon is still held
    await expect.poll(() => count('Text editors')).toBe(2);
    await page.mouse.up();

    // The copy follows the original subtree; a long-press adds no empty header
    const titles = await sample.titles();
    const original = titles.indexOf('Text editors');
    expect(titles.slice(original, original + 3)).toEqual(['Text editors', 'Emacs', 'Text editors']);
    await expect(page.getByTestId('titleLineInput')).toHaveCount(0);
  });

  // sample.org, "Archiving". The sample keeps its archive file in memory.
  // Archiving into a real archive file is tested in
  // e2e/tests/authenticated/archive.spec.js.
  const holiday = 'Plan the summer holiday';
  const libraryBooks = 'Return the library books';
  const openArchivingExamples = (sample) => sample.expand('Actions', 'Archiving');

  // Long-presses the refile icon of the selected header with the mouse and
  // waits until `title` is gone
  const archiveWithMouse = async (page, sample, title) => {
    // The click catcher overlays the icon, so press that
    const refile = page
      .locator('.header-action-drawer__ff-click-catcher-container', {
        has: page.getByTestId('org-refile'),
      })
      .locator('.header-action-drawer__ff-click-catcher');
    // Wait until no drawer moves anymore: if the icon moved away from under
    // the pointer, mouseleave would cancel the long-press
    await expect(sample.actionDrawer).toHaveCount(1);
    await expect(sample.actionDrawer).toHaveAttribute('data-at-rest', 'true');
    await refile.evaluate((icon) => icon.scrollIntoView({ block: 'center' }));
    await refile.hover();
    await page.mouse.down();
    // The header is archived after 600ms while the icon is still held
    await expect(sample.header(title)).toHaveCount(0);
    await page.mouse.up();
  };

  test('long-pressing refile archives the header and its subtree', async ({ page, sample }) => {
    await openArchivingExamples(sample);
    await sample.select(holiday);
    await expect(sample.header('Book the flights')).toBeVisible();

    await archiveWithMouse(page, sample, holiday);

    await expect(sample.header('Book the flights')).toHaveCount(0);
    await expect(sample.header(libraryBooks)).toBeVisible();
    await expect(page.locator('.agenda__title', { hasText: 'Refile' })).toHaveCount(0);
  });

  test('archives the examples one after the other, and undo brings them back', async ({
    page,
    sample,
  }) => {
    await openArchivingExamples(sample);
    await sample.select(holiday);
    await archiveWithMouse(page, sample, holiday);
    await sample.select(libraryBooks);
    await archiveWithMouse(page, sample, libraryBooks);

    // Without signing in, there are no undo buttons: the keyboard shortcut
    // undoes while a header is selected.
    await sample.select('Archiving');
    await page.keyboard.press('Control+/');

    await expect(sample.header(libraryBooks)).toBeVisible();
    await expect(sample.header(holiday)).toHaveCount(0);

    // The sample keeps every archive action in the history. Undo deselects
    // the header, so select one again.
    await sample.select('Archiving');
    await page.keyboard.press('Control+/');

    // The header comes back opened, as it was archived
    await expect(sample.header(holiday)).toBeVisible();
    await expect(sample.header('Book the flights')).toBeVisible();
  });

  // Touch screens: the browser follows a touch with mouse events and a
  // click, which must not also run the tap action after a long-press.
  // Chromium only: touches that are held need the DevTools protocol.
  test.describe('long-press with a finger', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'Needs the DevTools protocol');

    const fingerOn = async (page) => {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      const touch = (type, x, y) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
        });
      return {
        down: (x, y) => touch('touchStart', x, y),
        move: (x, y) => touch('touchMove', x, y),
        up: () => touch('touchEnd'),
      };
    };

    // Selects `title` and returns the middle of the icon `testId` once the
    // drawer has stopped moving
    const iconCenter = async (page, sample, title, testId) => {
      await sample.select(title);
      const drawer = page.getByTestId('header-action-drawer');
      await expect(drawer).toHaveCount(1);
      await expect(drawer).toHaveAttribute('data-at-rest', 'true');
      const icon = page.getByTestId(testId);
      await icon.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      const box = await icon.boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };

    const refileDialog = (page) => page.locator('.agenda__title', { hasText: 'Refile' });

    test('archives without opening the refile dialog or selecting another header', async ({
      page,
      sample,
    }) => {
      const finger = await fingerOn(page);
      await openArchivingExamples(sample);
      const { x, y } = await iconCenter(page, sample, holiday, 'org-refile');

      await finger.down(x, y);
      await expect(sample.header(holiday)).toHaveCount(0);
      await finger.up();

      // Give the click that follows the touch time to arrive
      await page.waitForTimeout(500);
      await expect(refileDialog(page)).toHaveCount(0);
      await expect(sample.actionDrawer).toHaveCount(0);
    });

    test('duplicates without also adding a new header', async ({ page, sample }) => {
      const finger = await fingerOn(page);
      const { x, y } = await iconCenter(page, sample, 'Tables', 'header-action-plus');
      const count = async () => (await sample.titles()).filter((t) => t === 'Tables').length;

      await finger.down(x, y);
      await expect.poll(count).toBe(2);
      await finger.up();

      await page.waitForTimeout(500);
      expect(await count()).toBe(2);
      await expect(page.getByTestId('titleLineInput')).toHaveCount(0);
    });

    test('runs the action of the next icon that is tapped', async ({ page, sample }) => {
      const finger = await fingerOn(page);
      const { x, y } = await iconCenter(page, sample, 'Tables', 'header-action-plus');
      const count = async () => (await sample.titles()).filter((t) => t === 'Tables').length;

      await finger.down(x, y);
      await expect.poll(count).toBe(2);
      await finger.up();
      await page.waitForTimeout(500);

      // An icon without a long-press action
      const tags = await page.getByTestId('drawer-action-tags').boundingBox();
      await finger.down(tags.x + tags.width / 2, tags.y + tags.height / 2);
      await finger.up();

      await expect(page.getByTestId('tags-editor-modal-title')).toBeVisible();
    });

    test('does not archive when the finger moves away', async ({ page, sample }) => {
      const finger = await fingerOn(page);
      await openArchivingExamples(sample);
      const { x, y } = await iconCenter(page, sample, holiday, 'org-refile');

      await finger.down(x, y);
      for (let step = 1; step <= 5; step++) {
        await finger.move(x + step * 30, y);
      }
      await page.waitForTimeout(1000);
      await finger.up();

      await expect(sample.header(holiday)).toHaveCount(1);
    });

    test('does not archive when the finger scrolls the page', async ({ page, sample }) => {
      const finger = await fingerOn(page);
      await openArchivingExamples(sample);
      const { x, y } = await iconCenter(page, sample, holiday, 'org-refile');

      await finger.down(x, y);
      // A slow drag, as when scrolling
      for (let step = 1; step <= 12; step++) {
        await finger.move(x, y - step * 10);
        await page.waitForTimeout(50);
      }
      await page.waitForTimeout(600);
      await finger.up();

      await expect(sample.header(holiday)).toHaveCount(1);
    });
  });

  test('tapping refile opens the refile dialog', async ({ page, sample }) => {
    await sample.select('Tables');

    await sample.action('org-refile');

    await expect(page.locator('.agenda__title', { hasText: 'Refile' })).toBeVisible();
    await expect(sample.header('Tables')).toBeVisible();
  });

  test('add a note adds a time-stamped note to the header', async ({ page, sample }) => {
    const header = await sample.select('Tables');
    await sample.actionByTitle('Add a note');
    await expect(page.locator('.drawer-modal__title', { hasText: 'Add note' })).toBeVisible();

    const note = page.getByTestId('titleLineInput');
    await note.fill('Remember the dogs');
    await expect(note).toHaveValue('Remember the dogs');
    await page.getByRole('button', { name: 'Add' }).click();
    // The editor clears the textarea once the note is added
    await expect(note).toHaveValue('');
    await sample.closeDrawer({ commit: false });

    await expect(header).toContainText(
      /Note taken on \[\d{4}-\d{2}-\d{2} \w{3} \d{2}:\d{2}\] \\\\\s*Remember the dogs/
    );
  });

  test.describe('sharing', () => {
    const shareTodoHeader = async (sample) => {
      await sample.expand('Actions', 'Todos');
      await sample.select('Learn how to use TODOs in organice');
      await sample.action('share');
    };

    const expectSharedSubtree = (title, text) => {
      expect(title).toBe('TODO Learn how to use TODOs in organice');
      expect(text).toMatch(/^\*+ TODO Learn how to use TODOs in organice$/m);
      expect(text).toContain('swipe right on it until the background turns green');
      expect(text).toMatch(/^\*+ There's also a setting/m);
    };

    test('uses the Web Share API when the browser supports it', async ({ page, sample }) => {
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'share', {
          configurable: true,
          value: (data) => {
            window.sharedData = data;
            return Promise.resolve();
          },
        });
      });

      await shareTodoHeader(sample);

      const shared = await page.waitForFunction(() => window.sharedData);
      const { title, text } = await shared.jsonValue();
      expectSharedSubtree(title, text);
    });

    test('falls back to an email draft without the Web Share API', async ({ page, sample }) => {
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
        window.open = (url) => {
          window.openedUrl = url;
        };
      });

      await shareTodoHeader(sample);

      const opened = await page.waitForFunction(() => window.openedUrl);
      const url = new URL(await opened.jsonValue());
      expect(url.protocol).toBe('mailto:');
      expectSharedSubtree(url.searchParams.get('subject'), url.searchParams.get('body'));
    });
  });
});
