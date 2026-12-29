import { test, expect } from '../../fixtures.js';
import {
  MARGIN,
  OPEN_DISTANCE,
  openSwipeActions,
  supportsTouchEvents,
  swipe,
  tap,
} from '../../helpers/gestures.js';
import {
  ACTION_BUTTON_WIDTH,
  ADVANCE_DISTANCE,
  OPEN_OFFSET,
  OPEN_THRESHOLD,
  SCROLL_CLOSE_DISTANCE,
  VELOCITY_WINDOW,
  fullSwipeDistance,
} from '../../../src/lib/swipe_gesture.js';

// sample.org, "Todos", "Adding and removing headers" and "Archiving":
// swipe right advances the TODO state; swipe left shows Archive and
// Delete, and a full swipe left deletes.

// Taps while a row is open use `tap`, never Playwright's click(): click()
// first scrolls its target into view, and a scroll may close the row (in
// Firefox also when the target is in view). `swipe` does not scroll a
// header that is in view.

// Longer than the time over which the speed at release is measured: the
// release is no flick.
const SLOW = { hold: VELOCITY_WINDOW + 100 };

// The examples in sample.org, "Archiving"
const HOLIDAY = 'Plan the summer holiday';
const LIBRARY_BOOKS = 'Return the library books';

// The examples in sample.org, "Adding and removing headers"
const DELETE_WITH_BUTTON = 'Delete me with the button';
const DELETE_WITH_FULL_SWIPE = 'Delete me with a full swipe';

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

    test('the buttons of a header of one line show their icon and label in full', async ({
      page,
      sample,
    }) => {
      await sample.expand('Actions', 'Archiving');
      const header = sample.header(LIBRARY_BOOKS);
      await openSwipeActions(page, header);
      await expect(header).toHaveCSS('margin-left', `-${OPEN_OFFSET}px`);

      for (const button of [archiveButton(header), deleteButton(header)]) {
        const isInButton = await button.evaluate((element) => {
          const outer = element.getBoundingClientRect();
          return [...element.children].map((child) => {
            const inner = child.getBoundingClientRect();
            return (
              inner.top >= outer.top &&
              inner.bottom <= outer.bottom &&
              inner.left >= outer.left &&
              inner.right <= outer.right
            );
          });
        });
        expect(isInButton).toEqual([true, true]);
      }
    });

    test('a swipe that is released early closes again', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');

      await swipe(page, header, 'left', { distance: OPEN_THRESHOLD - 20, ...SLOW });

      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(archiveButton(header)).toHaveCount(0);
    });

    test('tapping Delete deletes the header', async ({ page, sample }) => {
      await sample.expand('Actions', 'Adding and removing headers');
      const header = sample.header(DELETE_WITH_BUTTON);
      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();

      await tap(deleteButton(header));

      await expect(header).toHaveCount(0);
      await expect(sample.header(DELETE_WITH_FULL_SWIPE)).toBeVisible();
      await expect(sample.actionDrawer).toHaveCount(0);
    });

    test('a full swipe deletes the header', async ({ page, sample }) => {
      await sample.expand('Actions', 'Adding and removing headers');
      const header = sample.header(DELETE_WITH_FULL_SWIPE);

      await swipe(page, header, 'left');

      await expect(header).toHaveCount(0);
      await expect(sample.header(DELETE_WITH_BUTTON)).toBeVisible();
    });

    test('a full swipe on an open row deletes the header', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      const id = await header.getAttribute('data-header-id');
      // Measured while closed: an open row is wider by OPEN_OFFSET
      const { width: rowWidth } = await header.boundingBox();
      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();
      await expect(header).toHaveCSS('margin-left', `-${OPEN_OFFSET}px`);

      // Only as far as an open row needs; a closed row would just open.
      // The swipe starts on the Delete button.
      const distance = fullSwipeDistance(rowWidth) - OPEN_OFFSET + MARGIN;
      await swipe(page, header, 'left', { distance, ...SLOW });

      await expect(page.locator(`.header[data-header-id="${id}"]`)).toHaveCount(0);
    });
  });

  // sample.org, "Archiving". The sample keeps its archive file in memory.
  // Archiving into a real archive file is tested in
  // e2e/tests/authenticated/archive.spec.js.
  test.describe('Archive', () => {
    const swipeAndArchive = async (page, header) => {
      await openSwipeActions(page, header);
      await expect(archiveButton(header)).toBeVisible();
      await tap(archiveButton(header));
      await expect(header).toHaveCount(0);
    };

    test('archives the header and its subtree', async ({ page, sample }) => {
      await sample.expand('Actions', 'Archiving', HOLIDAY);
      await expect(sample.header('Book the flights')).toBeVisible();

      await swipeAndArchive(page, sample.header(HOLIDAY));

      await expect(sample.header('Book the flights')).toHaveCount(0);
      await expect(sample.header(LIBRARY_BOOKS)).toBeVisible();
      await expect(sample.actionDrawer).toHaveCount(0);
    });

    test('archives the examples one after the other, and undo brings them back', async ({
      page,
      sample,
    }) => {
      await sample.expand('Actions', 'Archiving', HOLIDAY);
      await swipeAndArchive(page, sample.header(HOLIDAY));
      await swipeAndArchive(page, sample.header(LIBRARY_BOOKS));

      // Without signing in, there are no undo buttons: the keyboard shortcut
      // undoes while a header is selected.
      await sample.select('Archiving');
      await page.keyboard.press('Control+/');

      await expect(sample.header(LIBRARY_BOOKS)).toBeVisible();
      await expect(sample.header(HOLIDAY)).toHaveCount(0);

      // The sample keeps every archive action in the history. Undo deselects
      // the header, so select one again.
      await sample.select('Archiving');
      await page.keyboard.press('Control+/');

      // The header comes back opened, as it was archived
      await expect(sample.header(HOLIDAY)).toBeVisible();
      await expect(sample.header('Book the flights')).toBeVisible();
    });
  });

  test.describe('with reduced motion', () => {
    test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: 'reduce' }));

    // Swipes the header left by `distance` with the mouse, in the page, and
    // returns whether the header is still in the document right after the
    // release, and its margin in the first animation frame that changes it
    // after the release. Read in the page, nothing is retried: a row that
    // slides is between its old and its new position in that frame, a row
    // that jumps is at its new position.
    const swipeInPage = (header, distance) =>
      header.evaluate(async (element, distance) => {
        const { right, top } = element.getBoundingClientRect();
        const y = top + 10;
        const startX = right - 10;
        const mouse = (target, type, x) =>
          target.dispatchEvent(
            new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })
          );

        mouse(element, 'mousedown', startX);
        for (let i = 1; i <= 10; i++) {
          mouse(document, 'mousemove', startX - (distance * i) / 10);
        }
        mouse(document, 'mouseup', startX - distance);
        const isConnected = element.isConnected;
        const atRelease = element.style.marginLeft;

        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        let firstChange = atRelease;
        for (let frame = 0; frame < 120 && firstChange === atRelease; frame++) {
          await nextFrame();
          firstChange = element.style.marginLeft;
        }
        return { isConnected, firstChange };
      }, distance);

    test('a row jumps open, without sliding', async ({ sample }) => {
      const header = sample.header('Tap on any header to open it');

      const { firstChange } = await swipeInPage(header, OPEN_DISTANCE);

      expect(firstChange).toEqual(`-${OPEN_OFFSET}px`);
      await expect(deleteButton(header)).toBeVisible();
    });

    test('a full swipe removes the header at once', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      const id = await header.getAttribute('data-header-id');
      const { width: rowWidth } = await header.boundingBox();

      const { isConnected } = await swipeInPage(header, fullSwipeDistance(rowWidth) + MARGIN);

      expect(isConnected).toBe(false);
      await expect(page.locator(`.header[data-header-id="${id}"]`)).toHaveCount(0);
    });
  });

  test.describe('an open row', () => {
    test('closes on a tap elsewhere, which does not select', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();

      await tap(sample.header('Actions').locator('.title-line-text'));

      await expect(archiveButton(header)).toHaveCount(0);
      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(sample.actionDrawer).toHaveCount(0);
      await expect(sample.header('Editing headers')).toHaveCount(0);
    });

    test('closes on a tap on the row, which does not select it', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();

      await tap(header.locator('.title-line-text'));

      await expect(archiveButton(header)).toHaveCount(0);
      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(sample.actionDrawer).toHaveCount(0);
      await expect(sample.header('This is a subheader too!')).toHaveCount(0);
    });

    test('closes when another row opens', async ({ page, sample }) => {
      const first = sample.header('Tap on any header to open it');
      const second = sample.header('Actions');
      // In view, so that swiping it does not scroll, which could close the
      // first row by itself
      await expect(second).toBeInViewport({ ratio: 1 });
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

    test('closes when the page scrolls', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();

      // Scroll whatever scrolls the header list, by far more than the
      // distance a scroll must move the open row to close it
      const moved = await header.evaluate((element, distance) => {
        let scroller = element.parentElement;
        while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
          scroller = scroller.parentElement;
        }
        scroller = scroller || document.scrollingElement;
        const before = element.getBoundingClientRect().top;
        scroller.scrollTop += distance;
        return before - element.getBoundingClientRect().top;
      }, 10 * SCROLL_CLOSE_DISTANCE);
      expect(moved).toBeGreaterThan(3 * SCROLL_CLOSE_DISTANCE);

      await expect(deleteButton(header)).toHaveCount(0);
      await expect(header).toHaveCSS('margin-left', '0px');
    });

    test('closes on a tap on a table in it, which does not select the table', async ({
      page,
      sample,
    }) => {
      await sample.expand('Tables');
      const header = sample.header('Tables');
      await openSwipeActions(page, header);
      await expect(deleteButton(header)).toBeVisible();

      await tap(header.locator('.table-part__cell').first());

      await expect(deleteButton(header)).toHaveCount(0);
      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(page.locator('.drawer-modal__title', { hasText: 'Edit table' })).toHaveCount(0);
      await expect(sample.actionDrawer).toHaveCount(0);
    });
  });

  // Touch events dispatched like the browser sends them for a finger,
  // also in the desktop projects. The swipes of the mobile projects use
  // touch already; taps there use the mouse (`tap` without `touch`).
  test.describe('with touch', () => {
    test.beforeEach(async ({ page }) => {
      test.skip(!(await supportsTouchEvents(page)), 'The browser cannot create touch events');
    });

    const TOUCH = { touch: true };

    test('a tap on an open row closes it without selecting it', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      await openSwipeActions(page, header, TOUCH);
      await expect(deleteButton(header)).toBeVisible();

      await tap(header.locator('.title-line-text'), TOUCH);

      await expect(deleteButton(header)).toHaveCount(0);
      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(sample.actionDrawer).toHaveCount(0);
      await expect(sample.header('This is a subheader too!')).toHaveCount(0);
    });

    test('a tap on Delete deletes the header', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      const id = await header.getAttribute('data-header-id');
      await openSwipeActions(page, header, TOUCH);
      await expect(deleteButton(header)).toBeVisible();

      await tap(deleteButton(header), TOUCH);

      await expect(page.locator(`.header[data-header-id="${id}"]`)).toHaveCount(0);
    });

    test('a tap on Archive archives the header and does nothing else', async ({ page, sample }) => {
      await sample.expand('Actions', 'Archiving');
      const header = sample.header(HOLIDAY);
      await openSwipeActions(page, header, TOUCH);
      await expect(archiveButton(header)).toBeVisible();

      await tap(archiveButton(header), TOUCH);

      await expect(header).toHaveCount(0);
      await expect(sample.header(LIBRARY_BOOKS)).toBeVisible();
      await expect(sample.actionDrawer).toHaveCount(0);
    });

    test('a swipe that starts on a button moves the row', async ({ page, sample }) => {
      const header = sample.header('Tap on any header to open it');
      const id = await header.getAttribute('data-header-id');
      await openSwipeActions(page, header, TOUCH);
      await expect(deleteButton(header)).toBeVisible();

      // A swipe right closes the open row
      await swipe(page, archiveButton(header), 'right', {
        ...TOUCH,
        at: 0.5,
        distance: ACTION_BUTTON_WIDTH / 2,
      });

      await expect(deleteButton(header)).toHaveCount(0);
      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(page.locator(`.header[data-header-id="${id}"]`)).toHaveCount(1);
    });
  });
});
