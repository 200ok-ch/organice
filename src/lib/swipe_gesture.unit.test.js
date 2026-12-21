import {
  ADVANCE_DISTANCE,
  DIRECTION_LOCK_DISTANCE,
  EDGE_GUARD_WIDTH,
  OPEN_OFFSET,
  OPEN_THRESHOLD,
  SWIPE_ACTIONS,
  SWIPE_STATES,
  advanceDistance,
  becameArmed,
  fullSwipeDistance,
  isSwiping,
  moveGesture,
  releaseGesture,
  startGesture,
  velocity,
} from './swipe_gesture';

const WIDTH = 400;
const START_X = 200;
const START_Y = 300;

const start = (options = {}) =>
  startGesture({ x: START_X, y: START_Y, time: 0, rowWidth: WIDTH, ...options });

// Moves the pointer from the start by `dx` (and `dy`) in slow steps,
// 5 px every 20 ms, too slow for a flick.
const moveBy = (gesture, dx, dy = 0) => {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 5));
  let moved = gesture;
  for (let step = 1; step <= steps; step++) {
    moved = moveGesture(moved, {
      x: START_X + (dx * step) / steps,
      y: START_Y + (dy * step) / steps,
      time: step * 20,
    });
  }
  return moved;
};

const lastTime = (gesture) => gesture.samples[gesture.samples.length - 1].time;

// Releases where the pointer is, after holding it still for `hold` ms
const release = (gesture, hold = 0) =>
  releaseGesture(gesture, {
    x: gesture.startX + (gesture.offset - (gesture.isOpen ? -OPEN_OFFSET : 0)),
    y: START_Y,
    time: lastTime(gesture) + hold,
  });

// Swipes by `dx` in slow steps and releases there
const swipe = (dx, options) => release(moveBy(start(options), dx));

describe('swipe_gesture', () => {
  describe('direction lock', () => {
    test('nothing is decided before the pointer has moved 10 px', () => {
      const gesture = moveBy(start(), DIRECTION_LOCK_DISTANCE - 1, DIRECTION_LOCK_DISTANCE - 1);
      expect(gesture.state).toBe(SWIPE_STATES.PENDING);
      expect(gesture.offset).toBe(0);
      expect(isSwiping(gesture)).toBe(false);
    });

    test('a horizontal movement of 10 px locks to a swipe', () => {
      const gesture = moveBy(start(), -DIRECTION_LOCK_DISTANCE, 9);
      expect(gesture.state).toBe(SWIPE_STATES.SWIPING);
      expect(gesture.offset).toBe(-DIRECTION_LOCK_DISTANCE);
      expect(isSwiping(gesture)).toBe(true);
    });

    test('a vertical movement locks to scrolling and holds it', () => {
      let gesture = moveBy(start(), 3, DIRECTION_LOCK_DISTANCE);
      expect(gesture.state).toBe(SWIPE_STATES.SCROLLING);
      gesture = moveGesture(gesture, { x: START_X + 300, y: START_Y, time: 1000 });
      expect(gesture.state).toBe(SWIPE_STATES.SCROLLING);
      expect(gesture.offset).toBe(0);
      expect(releaseGesture(gesture, { x: START_X + 300, y: START_Y, time: 1000 })).toBe(
        SWIPE_ACTIONS.NONE
      );
    });

    test('a diagonal movement counts as vertical', () => {
      expect(moveBy(start(), 12, 12).state).toBe(SWIPE_STATES.SCROLLING);
    });

    test('the horizontal lock holds when the pointer then moves vertically', () => {
      let gesture = moveBy(start(), 20);
      gesture = moveGesture(gesture, { x: START_X + 30, y: START_Y + 200, time: 1000 });
      expect(gesture.state).toBe(SWIPE_STATES.SWIPING);
      expect(gesture.offset).toBe(30);
    });
  });

  describe('left edge', () => {
    test('a touch within 20 px of the left edge does not start a swipe', () => {
      expect(start({ x: EDGE_GUARD_WIDTH - 1, isTouch: true }).canSwipe).toBe(false);
      expect(start({ x: EDGE_GUARD_WIDTH, isTouch: true }).canSwipe).toBe(true);
    });

    test('the mouse can start a swipe at the edge', () => {
      expect(start({ x: 0 }).canSwipe).toBe(true);
    });
  });

  describe('a press that cannot swipe', () => {
    test('never moves the row', () => {
      const gesture = moveBy(start({ canSwipe: false }), -200);
      expect(gesture.state).toBe(SWIPE_STATES.SCROLLING);
      expect(gesture.offset).toBe(0);
    });

    test('closes an open row with a tap', () => {
      expect(release(start({ canSwipe: false, isOpen: true }))).toBe(SWIPE_ACTIONS.CLOSE);
    });
  });

  describe('the row follows the pointer from where the gesture started', () => {
    test.each([30, 200, 370])('start at x = %i', (x) => {
      const gesture = moveGesture(moveGesture(start({ x }), { x: x + 5, y: START_Y, time: 10 }), {
        x: x - 50,
        y: START_Y,
        time: 20,
      });
      expect(gesture.offset).toBe(-50);
    });
  });

  describe('a tap', () => {
    test('does nothing on a closed row', () => {
      expect(release(start())).toBe(SWIPE_ACTIONS.NONE);
    });

    test('closes an open row', () => {
      expect(release(start({ isOpen: true }))).toBe(SWIPE_ACTIONS.CLOSE);
    });

    test('scrolling closes an open row', () => {
      expect(release(moveBy(start({ isOpen: true }), 0, 40))).toBe(SWIPE_ACTIONS.CLOSE);
    });
  });

  describe('swipe right', () => {
    test('is armed from 100 px', () => {
      expect(moveBy(start(), ADVANCE_DISTANCE - 1).state).toBe(SWIPE_STATES.SWIPING);
      expect(moveBy(start(), ADVANCE_DISTANCE).state).toBe(SWIPE_STATES.ADVANCE_ARMED);
    });

    test('advances when released while armed (99/100 px)', () => {
      expect(swipe(ADVANCE_DISTANCE - 1)).toBe(SWIPE_ACTIONS.CLOSE);
      expect(swipe(ADVANCE_DISTANCE)).toBe(SWIPE_ACTIONS.ADVANCE);
    });

    test('a fast swipe below 100 px does not advance', () => {
      let gesture = start();
      gesture = moveGesture(gesture, { x: START_X + 99, y: START_Y, time: 10 });
      expect(releaseGesture(gesture, { x: START_X + 99, y: START_Y, time: 10 })).toBe(
        SWIPE_ACTIONS.CLOSE
      );
    });

    test('is armed at 40 % of a narrow row', () => {
      expect(advanceDistance(200)).toBe(80);
      expect(advanceDistance(1000)).toBe(ADVANCE_DISTANCE);
      expect(swipe(79, { rowWidth: 200 })).toBe(SWIPE_ACTIONS.CLOSE);
      expect(swipe(80, { rowWidth: 200 })).toBe(SWIPE_ACTIONS.ADVANCE);
    });

    test('moving back un-arms', () => {
      const armed = moveBy(start(), 150);
      expect(armed.state).toBe(SWIPE_STATES.ADVANCE_ARMED);
      const back = moveGesture(armed, { x: START_X + 50, y: START_Y, time: 2000 });
      expect(back.state).toBe(SWIPE_STATES.SWIPING);
      expect(releaseGesture(back, { x: START_X + 50, y: START_Y, time: 2200 })).toBe(
        SWIPE_ACTIONS.CLOSE
      );
    });

    test('closes an open row and does not advance it', () => {
      const gesture = moveBy(start({ isOpen: true }), 300);
      expect(gesture.offset).toBe(0);
      expect(gesture.state).toBe(SWIPE_STATES.SWIPING);
      expect(release(gesture)).toBe(SWIPE_ACTIONS.CLOSE);
    });

    test('closes an open row after a short swipe right', () => {
      expect(swipe(20, { isOpen: true })).toBe(SWIPE_ACTIONS.CLOSE);
    });
  });

  describe('swipe left', () => {
    test('opens the row from 72 px (71/72 px)', () => {
      expect(release(moveBy(start(), -(OPEN_THRESHOLD - 1)), 200)).toBe(SWIPE_ACTIONS.CLOSE);
      expect(release(moveBy(start(), -OPEN_THRESHOLD), 200)).toBe(SWIPE_ACTIONS.OPEN);
    });

    test('a flick opens the row before 72 px', () => {
      let gesture = start();
      gesture = moveGesture(gesture, { x: START_X - 10, y: START_Y, time: 300 });
      gesture = moveGesture(gesture, { x: START_X - 40, y: START_Y, time: 340 });
      expect(velocity(gesture, 340)).toBeLessThan(-0.5);
      expect(releaseGesture(gesture, { x: START_X - 40, y: START_Y, time: 340 })).toBe(
        SWIPE_ACTIONS.OPEN
      );
    });

    test('a flick needs at least 30 px', () => {
      let gesture = start();
      gesture = moveGesture(gesture, { x: START_X - 29, y: START_Y, time: 10 });
      expect(releaseGesture(gesture, { x: START_X - 29, y: START_Y, time: 10 })).toBe(
        SWIPE_ACTIONS.CLOSE
      );
    });

    test('a flick needs more than 0.5 px/ms', () => {
      let gesture = start();
      gesture = moveGesture(gesture, { x: START_X - 10, y: START_Y, time: 300 });
      // 0.5 px/ms
      gesture = moveGesture(gesture, { x: START_X - 60, y: START_Y, time: 400 });
      expect(releaseGesture(gesture, { x: START_X - 60, y: START_Y, time: 400 })).toBe(
        SWIPE_ACTIONS.CLOSE
      );
    });

    test('holding still before the release is no flick', () => {
      let gesture = start();
      gesture = moveGesture(gesture, { x: START_X - 50, y: START_Y, time: 20 });
      expect(releaseGesture(gesture, { x: START_X - 50, y: START_Y, time: 200 })).toBe(
        SWIPE_ACTIONS.CLOSE
      );
    });

    test('a flick to the right does not open', () => {
      let gesture = start();
      gesture = moveGesture(gesture, { x: START_X + 40, y: START_Y, time: 20 });
      expect(releaseGesture(gesture, { x: START_X + 40, y: START_Y, time: 20 })).toBe(
        SWIPE_ACTIONS.CLOSE
      );
    });

    describe('full swipe distance', () => {
      test.each([
        // 0.55 × width below 200 px
        [300, 200],
        // 0.55 × width between 200 and 280 px
        [400, 220],
        // 0.55 × width above 280 px
        [1000, 280],
      ])('row width %i: %i px', (rowWidth, distance) => {
        expect(fullSwipeDistance(rowWidth)).toBe(distance);
        expect(moveBy(start({ rowWidth }), -(distance - 1)).state).toBe(SWIPE_STATES.SWIPING);
        expect(swipe(-(distance - 1), { rowWidth })).toBe(SWIPE_ACTIONS.OPEN);
        expect(moveBy(start({ rowWidth }), -distance).state).toBe(SWIPE_STATES.DELETE_ARMED);
        expect(swipe(-distance, { rowWidth })).toBe(SWIPE_ACTIONS.DELETE);
      });
    });

    test('moving back un-arms the full swipe', () => {
      const armed = moveBy(start(), -250);
      expect(armed.state).toBe(SWIPE_STATES.DELETE_ARMED);
      const back = moveGesture(armed, { x: START_X - 100, y: START_Y, time: 5000 });
      expect(back.state).toBe(SWIPE_STATES.SWIPING);
      expect(releaseGesture(back, { x: START_X - 100, y: START_Y, time: 5200 })).toBe(
        SWIPE_ACTIONS.OPEN
      );
    });

    test('speed alone never deletes', () => {
      let gesture = start();
      gesture = moveGesture(gesture, { x: START_X - 150, y: START_Y, time: 10 });
      expect(releaseGesture(gesture, { x: START_X - 150, y: START_Y, time: 10 })).toBe(
        SWIPE_ACTIONS.OPEN
      );
    });
  });

  describe('an open row', () => {
    test('starts at the open offset', () => {
      expect(start({ isOpen: true }).offset).toBe(-OPEN_OFFSET);
    });

    test('stays open after a short swipe left', () => {
      expect(swipe(-20, { isOpen: true })).toBe(SWIPE_ACTIONS.OPEN);
    });

    test('deletes on a full swipe counted from the open offset', () => {
      const distance = fullSwipeDistance(WIDTH);
      const almost = moveBy(start({ isOpen: true }), -(distance - OPEN_OFFSET - 1));
      expect(almost.state).toBe(SWIPE_STATES.SWIPING);
      const armed = moveBy(start({ isOpen: true }), -(distance - OPEN_OFFSET));
      expect(armed.state).toBe(SWIPE_STATES.DELETE_ARMED);
      expect(release(armed)).toBe(SWIPE_ACTIONS.DELETE);
    });
  });

  describe('becameArmed', () => {
    test('is true each time an armed state is entered', () => {
      const { PENDING, SWIPING, ADVANCE_ARMED, DELETE_ARMED, SCROLLING } = SWIPE_STATES;
      expect(becameArmed(SWIPING, ADVANCE_ARMED)).toBe(true);
      expect(becameArmed(SWIPING, DELETE_ARMED)).toBe(true);
      expect(becameArmed(PENDING, ADVANCE_ARMED)).toBe(true);
      expect(becameArmed(ADVANCE_ARMED, ADVANCE_ARMED)).toBe(false);
      expect(becameArmed(DELETE_ARMED, DELETE_ARMED)).toBe(false);
      expect(becameArmed(ADVANCE_ARMED, SWIPING)).toBe(false);
      expect(becameArmed(PENDING, SCROLLING)).toBe(false);
    });

    test('follows the states of a gesture that arms, un-arms and arms again', () => {
      let gesture = start();
      let previous = gesture.state;
      let ticks = 0;
      [50, 120, 50, 120, 130].forEach((dx, index) => {
        gesture = moveGesture(gesture, { x: START_X + dx, y: START_Y, time: index * 20 });
        if (becameArmed(previous, gesture.state)) ticks++;
        previous = gesture.state;
      });
      expect(ticks).toBe(2);
    });
  });
});
