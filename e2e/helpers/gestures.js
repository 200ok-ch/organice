import { test, expect } from '@playwright/test';
import {
  ADVANCE_DISTANCE,
  EDGE_GUARD_WIDTH,
  VELOCITY_WINDOW,
  fullSwipeDistance,
} from '../../src/lib/swipe_gesture.js';

const isMobileProject = () => ['Mobile Chrome', 'Mobile Safari'].includes(test.info().project.name);

// How far past a threshold the default swipes go, in px
const MARGIN = 20;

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
 *
 * Mobile projects get touch events; Playwright's touchscreen only supports
 * tap(), so they are dispatched directly. Desktop projects use the mouse.
 */
export const swipe = async (page, locator, direction, { distance, hold = 0, at } = {}) => {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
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
  if (isMobileProject()) {
    const touchAt = (x) => [{ identifier: 0, clientX: x, clientY: y }];
    await locator.dispatchEvent('touchstart', {
      touches: touchAt(startX),
      changedTouches: touchAt(startX),
      targetTouches: touchAt(startX),
    });
    for (let i = 1; i <= steps; i++) {
      const x = startX + (endX - startX) * (i / steps);
      await locator.dispatchEvent('touchmove', {
        touches: touchAt(x),
        changedTouches: touchAt(x),
        targetTouches: touchAt(x),
      });
    }
    if (hold) await page.waitForTimeout(hold);
    await locator.dispatchEvent('touchend', {
      touches: [],
      changedTouches: touchAt(endX),
      targetTouches: [],
    });
  } else {
    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(endX, y, { steps });
    if (hold) await page.waitForTimeout(hold);
    await page.mouse.up();
  }
};

// Swipes a header left by less than the full swipe and slowly, so that it
// opens and shows Archive and Delete.
export const openSwipeActions = (page, locator) =>
  swipe(page, locator, 'left', { distance: 110, hold: VELOCITY_WINDOW + 100 });
