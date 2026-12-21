import { test, expect } from '../../fixtures.js';
import { swipe, openSwipeActions } from '../../helpers/gestures.js';
import {
  ADVANCE_DISTANCE,
  OPEN_OFFSET,
  OPEN_THRESHOLD,
  VELOCITY_WINDOW,
} from '../../../src/lib/swipe_gesture.js';

// sample.org, "Todos", "Adding and removing headers" and "Archiving":
// swipe right advances the TODO state; swipe left shows Archive and
// Delete, and a full swipe left deletes.

// Longer than the time over which the speed at release is measured: the
// release is no flick.
const SLOW = { hold: VELOCITY_WINDOW + 100 };

const archiveButton = (header) => header.getByRole('button', { name: 'Archive' });
const deleteButton = (header) => header.getByRole('button', { name: 'Delete' });

test.describe('Swipe actions', () => {
  test.describe('swipe right', () => {
    test('advances the TODO state from any start position', async ({ page, sample }) => {
      await sample.expand('Actions', 'Todos');
      const header = sample.header('Learn how to use TODOs in organice');
      const keyword = header.locator('.todo-keyword');
      await expect(keyword).toHaveText('TODO');

      await swipe(page, header, 'right', { at: 0.1 });
      await expect(keyword).toHaveText('DONE');

      await swipe(page, header, 'right', { at: 0.5 });
      await expect(keyword).toHaveCount(0);
    });

    test('does not advance below 100 px', async ({ page, sample }) => {
      await sample.expand('Actions', 'Todos');
      const header = sample.header('Learn how to use TODOs in organice');
      const keyword = header.locator('.todo-keyword');

      await swipe(page, header, 'right', { distance: ADVANCE_DISTANCE - 15 });

      // The row springs back without changing anything
      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(keyword).toHaveText('TODO');
    });

    test('does not select the header', async ({ page, sample }) => {
      await sample.expand('Actions', 'Todos');
      const header = sample.header('Learn how to use TODOs in organice');

      await swipe(page, header, 'right');

      await expect(header.locator('.todo-keyword')).toHaveText('DONE');
      await expect(sample.actionDrawer).toHaveCount(0);
    });
  });

  test.describe('swipe left', () => {
    test('a short swipe opens the row and shows Archive and Delete', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      await expect(archiveButton(header)).toHaveCount(0);

      await openSwipeActions(page, header);

      await expect(archiveButton(header)).toBeVisible();
      await expect(deleteButton(header)).toBeVisible();
      await expect(header).toBeVisible();
      await expect(sample.actionDrawer).toHaveCount(0);
    });

    test('a swipe that is released early closes again', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');

      await swipe(page, header, 'left', { distance: OPEN_THRESHOLD - 20, ...SLOW });

      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(archiveButton(header)).toHaveCount(0);
    });

    test('tapping Delete deletes the header', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      const id = await header.getAttribute('data-header-id');
      await openSwipeActions(page, header);

      await deleteButton(header).click();

      await expect(page.locator(`.header[data-header-id="${id}"]`)).toHaveCount(0);
      await expect(sample.header('This is a subheader too!')).toHaveCount(0);
    });

    test('a full swipe deletes the header', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      const id = await header.getAttribute('data-header-id');

      await swipe(page, header, 'left', SLOW);

      await expect(page.locator(`.header[data-header-id="${id}"]`)).toHaveCount(0);
    });

    test('a full swipe on an open row deletes the header', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      const id = await header.getAttribute('data-header-id');
      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();

      await swipe(page, header, 'left', SLOW);

      await expect(page.locator(`.header[data-header-id="${id}"]`)).toHaveCount(0);
    });

    test('tapping Archive archives the header', async ({ page, sample }) => {
      await sample.expand('Actions', 'Archiving');
      const header = sample.header('Plan the summer holiday');
      await openSwipeActions(page, header);

      await archiveButton(header).click();

      await expect(sample.header('Plan the summer holiday')).toHaveCount(0);
      await expect(sample.header('Return the library books')).toBeVisible();
    });
  });

  test.describe('with reduced motion', () => {
    test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: 'reduce' }));

    test('a row opens, and a full swipe deletes', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      const id = await header.getAttribute('data-header-id');

      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();
      await expect(header).toHaveCSS('margin-left', `-${OPEN_OFFSET}px`);

      await swipe(page, header, 'left', SLOW);
      await expect(page.locator(`.header[data-header-id="${id}"]`)).toHaveCount(0);
    });
  });

  test.describe('an open row', () => {
    test('closes on a tap elsewhere, which does not select', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();

      await sample.header('Actions').locator('.title-line-text').click();

      await expect(archiveButton(header)).toHaveCount(0);
      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(sample.actionDrawer).toHaveCount(0);
      await expect(sample.header('Editing headers')).toHaveCount(0);
    });

    test('closes on a tap on the row, which does not select it', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();

      await header.locator('.title-line-text').click();

      await expect(archiveButton(header)).toHaveCount(0);
      await expect(sample.actionDrawer).toHaveCount(0);
      await expect(sample.header('This is a subheader too!')).toHaveCount(0);
    });

    test('closes when another row opens', async ({ page, sample }) => {
      const first = sample.header('Tap on any header to open it');
      const second = sample.header('Actions');
      await openSwipeActions(page, first);
      await expect(deleteButton(first)).toBeVisible();

      await openSwipeActions(page, second);

      await expect(deleteButton(second)).toBeVisible();
      await expect(deleteButton(first)).toHaveCount(0);
    });

    test('closes on a swipe right without advancing', async ({ page, sample }) => {
      await sample.expand('Actions', 'Todos');
      const header = sample.header('Learn how to use TODOs in organice');
      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();

      await swipe(page, header, 'right', { at: 0.5 });

      await expect(deleteButton(header)).toHaveCount(0);
      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(header.locator('.todo-keyword')).toHaveText('TODO');
    });
  });
});
