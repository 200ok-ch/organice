import { test, expect } from '@playwright/test';
import {
  ADVANCE_DISTANCE,
  EDGE_GUARD_WIDTH,
  FULL_SWIPE_MIN,
  OPEN_THRESHOLD,
  VELOCITY_WINDOW,
  fullSwipeDistance,
} from '../../src/lib/swipe_gesture.js';

const isMobileProject = () => ['Mobile Chrome', 'Mobile Safari'].includes(test.info().project.name);

// Whether the browser can create touch events (desktop Firefox and
// WebKit cannot).
export const supportsTouchEvents = (page) =>
  page.evaluate(() => typeof TouchEvent === 'function' && typeof Touch === 'function');

const touchAt = (x, y) => [{ identifier: 0, clientX: x, clientY: y }];

const dispatchTouch = (locator, type, x, y) =>
  locator.dispatchEvent(type, {
    touches: type === 'touchend' ? [] : touchAt(x, y),
    changedTouches: touchAt(x, y),
    targetTouches: type === 'touchend' ? [] : touchAt(x, y),
  });

// How far past a threshold the default swipes go, in px
export const MARGIN = 20;

// The box of an element once it rests. A header below a section that was
// just expanded still moves down, and a scroll that moves an open row
// closes it.
//
// expect.poll reads for the first time at once: `previous` starts empty,
// so that the two reads that are compared are 100 ms apart. A scroll may
// arrive late; `isExpected` tells whether the box is where it should be.
const restingBox = async (locator, isExpected = () => true) => {
  let previous = null;
  await expect
    .poll(
      async () => {
        const current = await locator.boundingBox();
        const isResting =
          !!previous &&
          !!current &&
          current.y === previous.y &&
          current.height === previous.height &&
          isExpected(current);
        previous = current;
        return isResting;
      },
      { intervals: [100] }
    )
    .toBe(true);
  return previous;
};

/**
 * Swipes a header horizontally.
 *
 * The header follows the pointer from where the swipe starts
 * (src/lib/swipe_gesture.js). Without `distance`, a swipe right goes far
 * enough to advance the TODO state, a swipe left far enough for the full
 * swipe that deletes the header.
 *
 * Options:
 * - `distance`: how far to move, in px.
 * - `hold`: how long to hold the pointer still before the release, in ms.
 *   Longer than VELOCITY_WINDOW, a short swipe is no flick.
 * - `at`: where to start, as a fraction of the width of the header.
 * - `touch`: use touch events, also in desktop projects. Without it,
 *   mobile projects get touch events and desktop projects the mouse.
 *
 * Playwright's touchscreen only supports tap(), so touch events are
 * dispatched directly, to the element of `locator`.
 *
 * The header is scrolled into view only when it is not in the viewport
 * from top to bottom. An open row sticks out of the viewport on the left,
 * which may make browsers scroll it into view (and so close it) when
 * Playwright asks them to.
 */
export const swipe = async (
  page,
  locator,
  direction,
  { distance, hold = 0, at, touch = isMobileProject() } = {}
) => {
  const { height: viewportHeight } = page.viewportSize();
  const isInView = (box) => !!box && box.y >= 0 && box.y + box.height <= viewportHeight;
  let box = await restingBox(locator);
  if (!isInView(box)) {
    await locator.scrollIntoViewIfNeeded();
    // A header taller than the viewport never fits into it
    box = await restingBox(locator, ({ y, height }) => y < viewportHeight && y + height > 0);
  }
  expect(box).toBeTruthy();

  const y = box.y + Math.min(box.height / 2, 15);
  const rowWidth = box.width;
  const swipeDistance =
    distance ??
    (direction === 'right' ? ADVANCE_DISTANCE + MARGIN : fullSwipeDistance(rowWidth) + MARGIN);
  // Start where there is room for the distance, away from the left edge
  // of the viewport, which belongs to the back gesture on iOS.
  const startX =
    at !== undefined
      ? box.x + box.width * at
      : direction === 'right'
      ? Math.max(box.x, EDGE_GUARD_WIDTH) + 10
      : Math.min(box.x + box.width - 10, page.viewportSize().width - 10);
  const endX = direction === 'right' ? startX + swipeDistance : startX - swipeDistance;
  expect(endX).toBeGreaterThanOrEqual(0);
  expect(endX).toBeLessThanOrEqual(page.viewportSize().width);

  const steps = 10;
  if (touch) {
    await dispatchTouch(locator, 'touchstart', startX, y);
    for (let i = 1; i <= steps; i++) {
      const x = startX + (endX - startX) * (i / steps);
      await dispatchTouch(locator, 'touchmove', x, y);
    }
    if (hold) await page.waitForTimeout(hold);
    await dispatchTouch(locator, 'touchend', endX, y);
  } else {
    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(endX, y, { steps });
    if (hold) await page.waitForTimeout(hold);
    await page.mouse.up();
  }
};

// Halfway between the distance that opens a row and the shortest full
// swipe, in px.
export const OPEN_DISTANCE = Math.round((OPEN_THRESHOLD + FULL_SWIPE_MIN) / 2);

// Swipes a header left by less than the full swipe and slowly, so that it
// opens and shows Archive and Delete.
export const openSwipeActions = (page, locator, options = {}) =>
  swipe(page, locator, 'left', {
    distance: OPEN_DISTANCE,
    hold: VELOCITY_WINDOW + 100,
    ...options,
  });

/**
 * Taps the middle of the element of `locator`, without scrolling (that
 * would close an open row). With `touch`, touchstart and touchend first,
 * then the mouse events and the click that browsers send after a tap;
 * without, only the mouse events and the click. The events are dispatched
 * directly, as in `swipe`.
 */
export const tap = async (locator, { touch = false } = {}) => {
  const box = await locator.boundingBox();
  expect(box).toBeTruthy();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  if (touch) {
    await dispatchTouch(locator, 'touchstart', x, y);
    await dispatchTouch(locator, 'touchend', x, y);
  }
  for (const type of ['mousedown', 'mouseup', 'click']) {
    await locator.dispatchEvent(type, { clientX: x, clientY: y, button: 0 });
  }
};
