import { test, expect } from '../../fixtures.js';
import { MARGIN, OPEN_DISTANCE, openSwipeActions, swipe, tap } from '../../helpers/gestures.js';
import {
  DIRECTION_LOCK_DISTANCE,
  EDGE_GUARD_WIDTH,
  VELOCITY_WINDOW,
  advanceDistance,
  fullSwipeDistance,
} from '../../../src/lib/swipe_gesture.js';

// sample.org, "Vibration for gestures": swipes, long-press reordering and
// long-pressing the plus icon vibrate briefly where the browser can. The
// test records the calls of navigator.vibrate: 20 ms is a medium tick, 10 ms
// a light one (src/lib/haptics.js).
const vibrations = (page) => page.evaluate(() => window.__vibrations);

// The example in sample.org, "Vibration for gestures"
const SWIPE_EXAMPLE = 'Swipe me until you feel a vibration';

// Longer than the time over which the speed at release is measured: the
// release is no flick.
const SLOW = { hold: VELOCITY_WINDOW + 100 };

// Taps on an open row use `tap`, not click(): click() scrolls its target
// into view first, and a scroll may close the row (see swipe-actions.spec.js).
const archiveButton = (header) => header.getByRole('button', { name: 'Archive' });
const deleteButton = (header) => header.getByRole('button', { name: 'Delete' });

test.beforeEach(async ({ page, sample }) => {
  await page.addInitScript(() => {
    window.__vibrations = [];
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: (duration) => {
        window.__vibrations.push(duration);
        return true;
      },
    });
  });
  // The fixture has loaded /sample already; load it again with the stub.
  await sample.open();
  expect(await vibrations(page)).toEqual([]);
});

// Presses on the middle of a header until it is picked up for reordering.
const pickUp = async (page, header) => {
  await header.scrollIntoViewIfNeeded();
  const box = await header.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(header).toHaveClass(/header--long-press-dragging/);
};

// Presses a header with the mouse where a swipe in `direction` has room,
// as `swipe` of e2e/helpers/gestures.js does. Returns a function that
// moves the pointer to `distance` px from the start, and the row width.
const pressForSwipe = async (page, header, direction) => {
  const box = await header.boundingBox();
  const startX =
    direction === 'right'
      ? Math.max(box.x, EDGE_GUARD_WIDTH) + 10
      : Math.min(box.x + box.width - 10, page.viewportSize().width - 10);
  const sign = direction === 'right' ? 1 : -1;

  // hover() scrolls the header into view and waits until it rests
  await header.hover({ position: { x: startX - box.x, y: Math.min(box.height / 2, 15) } });
  const { y: top } = await header.boundingBox();
  const y = top + Math.min(box.height / 2, 15);
  await page.mouse.down();
  const moveTo = (distance) => page.mouse.move(startX + sign * distance, y, { steps: 5 });
  return { moveTo, rowWidth: box.width };
};

test.describe('Haptic feedback', () => {
  test.describe('swipe', () => {
    test('a swipe right ticks once when releasing starts to advance the todo state', async ({
      page,
      sample,
    }) => {
      await sample.expand('Actions', 'Vibration for gestures');
      const header = sample.header(SWIPE_EXAMPLE);

      await swipe(page, header, 'right');

      await expect(header.locator('.todo-keyword')).toHaveText('DONE');
      expect(await vibrations(page)).toEqual([10]);
    });

    test('a swipe right ticks when it is armed, before the release, and again when armed anew', async ({
      page,
      sample,
    }) => {
      await sample.expand('Actions', 'Vibration for gestures');
      const header = sample.header(SWIPE_EXAMPLE);
      const keyword = header.locator('.todo-keyword');
      await expect(keyword).toHaveText('TODO');

      const { moveTo, rowWidth } = await pressForSwipe(page, header, 'right');
      const armed = advanceDistance(rowWidth) + MARGIN;
      const unarmed = Math.max(DIRECTION_LOCK_DISTANCE + 5, advanceDistance(rowWidth) - MARGIN);

      await moveTo(unarmed);
      expect(await vibrations(page)).toEqual([]);
      await moveTo(armed);
      expect(await vibrations(page)).toEqual([10]);
      await moveTo(unarmed);
      expect(await vibrations(page)).toEqual([10]);
      await moveTo(armed);
      expect(await vibrations(page)).toEqual([10, 10]);
      await moveTo(unarmed);
      await page.mouse.up();

      // Released unarmed: nothing happens and no tick on release
      await expect(header).toHaveCSS('margin-left', '0px');
      await expect(keyword).toHaveText('TODO');
      expect(await vibrations(page)).toEqual([10, 10]);
    });

    test('a full swipe left ticks when it is armed to delete, before the release', async ({
      page,
      sample,
    }) => {
      const header = sample.header('Tap on any header to open it');
      const id = await header.getAttribute('data-header-id');

      const { moveTo, rowWidth } = await pressForSwipe(page, header, 'left');
      // Far enough to open the row, but not to delete: no tick
      await moveTo(OPEN_DISTANCE);
      expect(await vibrations(page)).toEqual([]);
      await moveTo(fullSwipeDistance(rowWidth) + MARGIN);
      expect(await vibrations(page)).toEqual([10]);
      await page.waitForTimeout(SLOW.hold);
      await page.mouse.up();

      await expect(page.locator(`.header[data-header-id="${id}"]`)).toHaveCount(0);
      expect(await vibrations(page)).toEqual([10]);
    });

    test('opening and closing the buttons and tapping them do not tick', async ({
      page,
      sample,
    }) => {
      await sample.expand('Actions', 'Archiving');
      const holiday = sample.header('Plan the summer holiday');
      const libraryBooks = sample.header('Return the library books');

      await openSwipeActions(page, holiday);
      await expect(archiveButton(holiday)).toBeVisible();
      // A swipe right on the open row closes it
      await swipe(page, holiday, 'right', { distance: OPEN_DISTANCE, ...SLOW });
      await expect(archiveButton(holiday)).toHaveCount(0);
      await openSwipeActions(page, holiday);
      await expect(archiveButton(holiday)).toBeVisible();
      await tap(archiveButton(holiday));
      await expect(holiday).toHaveCount(0);

      await openSwipeActions(page, libraryBooks);
      await expect(deleteButton(libraryBooks)).toBeVisible();
      await tap(deleteButton(libraryBooks));
      await expect(libraryBooks).toHaveCount(0);

      expect(await vibrations(page)).toEqual([]);
    });
  });

  test.describe('long-press reorder', () => {
    test('ticks on pickup and when the header moves', async ({ page, sample }) => {
      const header = sample.header(/^Tables/);
      await pickUp(page, header);
      expect(await vibrations(page)).toEqual([20]);

      const target = sample.header('Timestamps');
      // The list may still scroll while a header is dragged: move to where
      // the target is now, until it is marked as the place of the drop.
      await expect
        .poll(async () => {
          const box = await target.boundingBox();
          await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8, { steps: 5 });
          return target.evaluate((element) =>
            element.classList.contains('header--reorder-drop-after')
          );
        })
        .toBe(true);
      await page.mouse.up();

      const positionAfterTarget = async () => {
        const titles = await sample.titles();
        return titles.indexOf('Tables') - titles.indexOf('Timestamps');
      };
      await expect.poll(positionAfterTarget).toBe(1);
      expect(await vibrations(page)).toEqual([20, 10]);
    });

    test('dropping a header where it is does not tick a second time', async ({ page, sample }) => {
      const titlesBefore = await sample.titles();
      const header = sample.header(/^Tables/);
      await pickUp(page, header);
      await page.mouse.up();

      await expect(header).not.toHaveClass(/header--long-press-dragging/);
      expect(await sample.titles()).toEqual(titlesBefore);
      expect(await vibrations(page)).toEqual([20]);
    });
  });

  test('long-pressing the plus icon ticks when the header is duplicated', async ({
    page,
    sample,
  }) => {
    await sample.expand('Actions', /^Moving headers/, 'A few of my favorite things');
    await sample.select('Text editors');
    const count = async (title) => (await sample.titles()).filter((t) => t === title).length;
    // The click catcher overlays the icon, so press that
    const plusIcon = page
      .locator('.header-action-drawer__ff-click-catcher-container', {
        has: page.getByTestId('header-action-plus'),
      })
      .locator('.header-action-drawer__ff-click-catcher');
    // Wait until no drawer moves anymore: if the icon moved away from
    // under the pointer, mouseleave would cancel the long-press
    await expect(sample.actionDrawer).toHaveCount(1);
    await expect(sample.actionDrawer).toHaveAttribute('data-at-rest', 'true');
    await plusIcon.evaluate((icon) => icon.scrollIntoView({ block: 'center' }));

    await plusIcon.hover();
    await page.mouse.down();
    await expect.poll(() => count('Text editors')).toBe(2);
    await page.mouse.up();

    expect(await vibrations(page)).toEqual([20]);
  });
});
