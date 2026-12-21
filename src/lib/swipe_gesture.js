// The swipe gesture on a header, modelled on the lists of iOS (Mail,
// Reminders). Pure functions: the component feeds pointer positions in
// and renders the offset and the state that come out. Colour, icon and
// the action on release all follow the same state, so they cannot
// disagree.
//
// A gesture is a plain object:
//
//   const gesture = startGesture({ x, y, time, rowWidth, isOpen, isTouch });
//   const moved = moveGesture(gesture, { x, y, time });
//   const action = releaseGesture(moved, { x, y, time });
//
// A press that cannot swipe (`canSwipe: false`, or a touch at the left
// edge) is a gesture too, but never moves the row: it is a tap or scrolling.

// Nothing happens until the pointer has moved this far, in px. Then the
// gesture locks to horizontal (a swipe) or vertical (scrolling).
export const DIRECTION_LOCK_DISTANCE = 10;

// A touch that starts this close to the left edge of the viewport belongs
// to the back gesture of iOS and does not start a swipe, in px.
export const EDGE_GUARD_WIDTH = 20;

// Swipe right: armed to advance the TODO state from this distance, in px,
// but at most at this fraction of the row width.
export const ADVANCE_DISTANCE = 100;
export const ADVANCE_MAX_FRACTION = 0.4;

// Swipe left: two buttons, Archive and Delete, of this width each, in px.
export const ACTION_BUTTON_WIDTH = 72;
// How far an open row is moved to the left, in px.
export const OPEN_OFFSET = 2 * ACTION_BUTTON_WIDTH;
// A release from this distance to the left opens the row, in px.
export const OPEN_THRESHOLD = ACTION_BUTTON_WIDTH;
// A scroll closes an open row once it has moved the row up or down by
// more than this, in px. Smaller moves (sub-pixel jitter, a browser that
// scrolls an element into view that is in view already) and scrolling
// that does not move the row (sideways, another element) leave it open.
export const SCROLL_CLOSE_DISTANCE = 10;

// A flick to the left opens the row although it is released before
// OPEN_THRESHOLD: faster than FLICK_VELOCITY (px/ms) and at least
// FLICK_MIN_DISTANCE (px) in total. Speed alone never deletes.
export const FLICK_VELOCITY = 0.5;
export const FLICK_MIN_DISTANCE = 30;
// The velocity at release is measured over this last stretch of time, in ms.
export const VELOCITY_WINDOW = 100;

// Swipe left: armed to delete from this fraction of the row width, but at
// least FULL_SWIPE_MIN and at most FULL_SWIPE_MAX, in px.
export const FULL_SWIPE_FRACTION = 0.55;
export const FULL_SWIPE_MIN = 200;
export const FULL_SWIPE_MAX = 280;

// The state of a gesture. These names are stable: the component renders
// them, and feedback such as a haptic tick hooks into them (see
// `becameArmed`).
export const SWIPE_STATES = {
  // The pointer has moved less than DIRECTION_LOCK_DISTANCE: nothing is
  // decided yet. A release in this state is a tap.
  PENDING: 'pending',
  // Locked vertical: not a swipe, the page scrolls.
  SCROLLING: 'scrolling',
  // Locked horizontal, the row follows the pointer, no action armed.
  SWIPING: 'swiping',
  // Locked horizontal, a release advances the TODO state.
  ADVANCE_ARMED: 'advance-armed',
  // Locked horizontal, a release deletes the header (full swipe).
  DELETE_ARMED: 'delete-armed',
};

// What a release does.
export const SWIPE_ACTIONS = {
  // Nothing: a tap or scrolling on a closed row.
  NONE: 'none',
  ADVANCE: 'advance',
  DELETE: 'delete',
  // The row stays open at OPEN_OFFSET and shows Archive and Delete.
  OPEN: 'open',
  // The row goes back to its closed position.
  CLOSE: 'close',
};

// Distances are rounded to whole px: 0.55 × 400 is 220.00000000000003.
export const advanceDistance = (rowWidth) =>
  Math.min(ADVANCE_DISTANCE, Math.round(ADVANCE_MAX_FRACTION * rowWidth));

export const fullSwipeDistance = (rowWidth) =>
  Math.min(FULL_SWIPE_MAX, Math.max(FULL_SWIPE_MIN, Math.round(FULL_SWIPE_FRACTION * rowWidth)));

export const isArmed = (state) =>
  state === SWIPE_STATES.ADVANCE_ARMED || state === SWIPE_STATES.DELETE_ARMED;

// Whether a gesture became armed between two of its states: true each
// time it enters ADVANCE_ARMED or DELETE_ARMED, also after it un-armed.
export const becameArmed = (previousState, nextState) =>
  isArmed(nextState) && nextState !== previousState;

// Whether the row moves with the pointer.
export const isSwiping = (gesture) =>
  !!gesture &&
  (gesture.state === SWIPE_STATES.SWIPING ||
    gesture.state === SWIPE_STATES.ADVANCE_ARMED ||
    gesture.state === SWIPE_STATES.DELETE_ARMED);

// The offset of the row in px (positive: to the right) when it is at rest.
export const restingOffset = (isOpen) => (isOpen ? -OPEN_OFFSET : 0);

export const startGesture = ({
  x,
  y,
  time,
  rowWidth,
  isOpen = false,
  isTouch = false,
  canSwipe = true,
}) => ({
  startX: x,
  startY: y,
  rowWidth,
  isOpen,
  canSwipe: canSwipe && !(isTouch && x < EDGE_GUARD_WIDTH),
  state: SWIPE_STATES.PENDING,
  offset: restingOffset(isOpen),
  samples: [{ x, time }],
});

const offsetFor = (gesture, dx) => {
  const offset = restingOffset(gesture.isOpen) + dx;
  // A swipe right closes an open row; it does not advance in the same
  // gesture.
  const maximum = gesture.isOpen ? 0 : gesture.rowWidth;
  return Math.max(-gesture.rowWidth, Math.min(maximum, offset));
};

const stateFor = (gesture, offset) => {
  if (!gesture.isOpen && offset >= advanceDistance(gesture.rowWidth)) {
    return SWIPE_STATES.ADVANCE_ARMED;
  }
  if (-offset >= fullSwipeDistance(gesture.rowWidth)) {
    return SWIPE_STATES.DELETE_ARMED;
  }
  return SWIPE_STATES.SWIPING;
};

const recentSamples = (samples, time) =>
  samples.filter((sample) => time - sample.time <= VELOCITY_WINDOW);

export const moveGesture = (gesture, { x, y, time }) => {
  if (gesture.state === SWIPE_STATES.SCROLLING) {
    return gesture;
  }

  const dx = x - gesture.startX;
  const dy = y - gesture.startY;
  const samples = [...recentSamples(gesture.samples, time), { x, time }];

  if (gesture.state === SWIPE_STATES.PENDING) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < DIRECTION_LOCK_DISTANCE) {
      return { ...gesture, samples };
    }
    if (!gesture.canSwipe || Math.abs(dx) <= Math.abs(dy)) {
      return { ...gesture, samples, state: SWIPE_STATES.SCROLLING };
    }
  }

  const offset = offsetFor(gesture, dx);
  return { ...gesture, samples, offset, state: stateFor(gesture, offset) };
};

// Velocity of the pointer over the last VELOCITY_WINDOW ms, in px/ms
// (negative: to the left).
export const velocity = (gesture, time) => {
  const samples = recentSamples(gesture.samples, time);
  if (samples.length < 2) {
    return 0;
  }
  const first = samples[0];
  const last = samples[samples.length - 1];
  const duration = Math.max(time, last.time) - first.time;
  return duration > 0 ? (last.x - first.x) / duration : 0;
};

export const releaseGesture = (gesture, { x, y, time }) => {
  const released = moveGesture(gesture, { x, y, time });
  const closedOrNothing = released.isOpen ? SWIPE_ACTIONS.CLOSE : SWIPE_ACTIONS.NONE;

  switch (released.state) {
    case SWIPE_STATES.PENDING:
    case SWIPE_STATES.SCROLLING:
      return closedOrNothing;
    case SWIPE_STATES.ADVANCE_ARMED:
      return SWIPE_ACTIONS.ADVANCE;
    case SWIPE_STATES.DELETE_ARMED:
      return SWIPE_ACTIONS.DELETE;
    default:
      break;
  }

  const dx = x - released.startX;
  if (released.isOpen && dx > 0) {
    return SWIPE_ACTIONS.CLOSE;
  }

  const isFlickLeft = velocity(released, time) < -FLICK_VELOCITY && dx <= -FLICK_MIN_DISTANCE;
  if (-released.offset >= OPEN_THRESHOLD || isFlickLeft) {
    return SWIPE_ACTIONS.OPEN;
  }
  return SWIPE_ACTIONS.CLOSE;
};
