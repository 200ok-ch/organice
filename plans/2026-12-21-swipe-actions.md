# Swipe actions on headers, rebuilt to the iOS model

## Context

Before this change, swiping a header was hand-built in `Header`: swipe
right advanced the TODO state, swipe left removed the header. It had
these problems:

- Whether releasing triggered the action depended on where on the screen
  the swipe started (`currentDragX >= 2 * dragStartX`), while the
  background turned green or red at a fixed 80 px. Colour and action
  disagreed.
- A swipe that started at the left screen edge worked best, although
  that edge belongs to the back gesture of iOS.
- A horizontal swipe could still scroll the page, and could be cancelled
  halfway by vertical movement.
- Archiving (PR #1164) was hidden behind a long-press on the refile icon.

Decisions (munen, 2026-12-21):

- Keep a custom implementation, follow the behaviour of iOS lists
  (Mail, Reminders). No swipe library: the native
  `UISwipeActionsConfiguration` is not available in a web view, and the
  web libraries want to own the row.
- Swipe right stays single-stage: advance the TODO state.
- Swipe left becomes two-stage, as in Mail: a short swipe reveals the
  buttons **Archive** and **Delete**, a full swipe deletes. Both actions
  that take the header out of the file are on the same side.
- The full swipe is Delete, not Archive: archiving needs a connection
  and can fail.
- Archiving is only available through the swipe. The long-press on the
  refile icon that #1164 added is removed; the icon only opens the refile
  dialog.
- The swipe rebuild is its own pull request (#1169), based on
  `feat/archive-subtree` (#1164). Haptic feedback (#1168) builds on it.

## Behaviour

### Gesture model

One pure module, `src/lib/swipe_gesture.js`, decides everything. It
gets the start point, the current point, timestamps, the row width,
whether the row was open at the start and whether it can swipe, and
returns the offset of the row and one state (`SWIPE_STATES`: `pending`,
`scrolling`, `swiping`, `advance-armed`, `delete-armed`). The component
only renders that state. Colour, icon and action all follow the same
state, so they cannot disagree. `becameArmed(previous, next)` is true
each time a gesture enters an armed state; the haptic tick of #1168 uses
it.

- **Direction lock.** Nothing happens until `max(|dx|, |dy|)` reaches
  10 px. Then the gesture is horizontal if `|dx| > |dy|`, otherwise it
  is not a swipe and the page scrolls. The decision is made once and
  held until release. After a horizontal lock the page does not scroll
  (`touch-action: pan-y` on the header, `preventDefault` on
  `touchmove`, which needs a non-passive listener).
- **The row follows the pointer** 1:1, measured from where the gesture
  started, not from the screen edge.
- **Presses that cannot swipe** never move the row: on a disabled header
  (`shouldDisableActions`), in a table, while Archive is pending, and
  touches that start within 20 px of the left edge of the viewport (back
  gesture of iOS; this does not apply to the mouse). A tap among them
  still closes an open row, like any other tap on it, except while
  Archive is pending. Once they move, they do nothing.
- The distances of the advance and the full swipe are rounded to whole
  px (0.55 × 400 is 220.00000000000003).

### Swipe right: advance the TODO state

- Armed when the row is at least `ADVANCE_DISTANCE` = 100 px to the
  right, at most 40 % of the row width.
- Armed: the background snaps from grey (`--base2`) to green (no fade
  tied to the distance), the check icon is shown enlarged. Moving back
  un-arms.
- Release while armed: advance the TODO state, the row springs back.
  Release before: the row springs back, nothing happens.
- A swipe right on an open row (see below) closes it, however short, and
  does not advance in the same gesture.

### Swipe left: Archive and Delete

Two buttons sit behind the right edge of the row, 72 px each, with icon
and label: **Archive** (inner, grey) and **Delete** (outer, at the
screen edge, red).

- While dragging, the buttons are uncovered as the row moves.
- Release at 72 px or more (half of the buttons), or a flick to the
  left (faster than 0.5 px/ms over the last 100 ms, and at least 30 px):
  the row stays **open** at 144 px. Release before that: it closes.
- **Full swipe.** At `clamp(0.55 × row width, 200 px, 280 px)` the
  swipe is armed for Delete: the Delete button grows over the whole
  uncovered area, Archive disappears. Moving back un-arms. Release
  while armed deletes with the slide-out and collapse animation. Speed
  alone never deletes.
- A swipe can start on the buttons of an open row and moves the row, as
  in iOS Mail; only a tap on a button runs it.
- **Open row.**
  - Tap Delete: deletes, same animation.
  - Tap Archive: calls `syncBackend.archiveHeader(path, headerId)`, the
    action of PR #1164, unchanged. While its promise is pending, the
    Archive button shows a spinner, and taps and swipes on the row and
    its buttons do nothing. On `true` the header is gone from the store.
    On `false` the row closes; the action has already shown "Not
    archived. …".
  - Only one row is open at a time. The id of the open row lives in
    the state of `HeaderList`.
  - The row closes on: a tap on the row or anywhere outside the
    buttons, scrolling, a swipe right on it, the start of a swipe on
    another row, the start of a long-press reorder, when the selected
    header changes, and when the header disappears from the list. A tap
    that closes a row does nothing else: it does not select or toggle
    the header.
- The buttons are `<button>` elements with `aria-label`; they cannot be
  focused while the row is closed. While Archive is pending they get
  `aria-disabled` instead of `disabled`: disabled buttons swallow the
  mouse events in some browsers, which would bypass the closing logic.

### Decisions on details

- **Fixed colours**, not from the theme, with white text: Delete
  `#d32f2f` (contrast 4.98:1), armed advance `#008000` (5.14:1), Archive
  `#5f6b7a` (5.43:1). White on the theme colours falls to 2.0–4.2:1 in
  Smyck, One Dark, One Light and Code Dark.
- **What counts as scrolling.** A touch on the open row that locks
  vertical closes it at once. Any other `scroll` event closes it only
  once the row has moved up or down by more than `SCROLL_CLOSE_DISTANCE`
  (10 px) since it opened. Browsers also send scroll events that do not
  move the row, or hardly: sideways, of another element, or when an
  element is scrolled into view that is in view already.
- **The click after a gesture.** `HeaderList` swallows the click that
  follows a swipe with the mouse or a tap that closed a row (within 1 s,
  reset by the next real press). Otherwise the click would select the
  header, and the selection change would close the row that just opened.
  The mouse events that browsers emulate after a tap do not reset it
  (`sourceCapabilities.firesTouchEvents`, otherwise 1 s after the last
  touch).

### Unchanged

- Long-press reorder: a movement of more than 8 px cancels the
  long-press, so swipe and reorder do not collide.
- Long-press on the plus icon duplicates the header.
- Undo for deleting and archiving.
- Animations stay on `react-motion`; no new dependency. With
  `prefers-reduced-motion: reduce`, the row does not slide: it jumps to
  its position, and a deleted header is removed at once.

## Files

- `src/lib/swipe_gesture.js`, `src/lib/swipe_gesture.unit.test.js`:
  constants, direction lock, state from positions, what a release does
  (`advance`, `delete`, `open`, `close`).
- `src/components/OrgFile/components/Header/index.js`,
  `stylesheet.css`: use the module, render the buttons, pending state
  of Archive.
- `src/components/OrgFile/components/HeaderList/index.js`: the open
  row, closing it, swallowing clicks.
- `src/components/OrgFile/components/Header/Header.unit.test.js`: what
  the sample cannot show: Archive that is pending or fails, the scroll
  threshold, disabled headers.
- `e2e/helpers/gestures.js`: `swipe`, `openSwipeActions` and `tap`.
  `tap` dispatches events instead of `click()`, which may scroll and so
  close the row.
- `e2e/tests/org-file/swipe-actions.spec.js`,
  `e2e/tests/authenticated/archive.spec.js`.

## Documentation

- `sample.org`: swiping right in "Learn how to use TODOs in organice";
  removing a header in "Adding and removing headers", with the examples
  "Delete me with the button" and "Delete me with a full swipe", which
  the e2e tests delete; "Archiving" (swipe left and tap Archive).
- `README.org`: a section "Swipe actions" (`CUSTOM_ID` `swipe_actions`);
  "Archiving" links to it.
- `changelog.org`, under `* [2026-12-21 Mon]`, `** Changed`: "Swiping a
  header left shows Archive and Delete". The entry of #1164 names the
  swipe.

## Verification

- Unit tests of `swipe_gesture.js` for the rules above, including the
  boundaries (99/100 px, 71/72 px, the three ranges of the full swipe
  distance, flick, edge start, vertical lock, open row).
- e2e, Chromium locally, the full matrix in CI:
  - a swipe right advances from any start position, and does not below
    100 px;
  - a short swipe left opens the row and shows both buttons;
  - Delete by tap and by full swipe; Archive by tap in the sample (the
    header is gone) and with the WebDAV mock;
  - a tap elsewhere closes the row without selecting; opening a second
    row closes the first;
  - with touch events and with reduced motion.
- Not verifiable here: the feel on a phone, and that the page does not
  scroll during a horizontal swipe on iOS. That needs a TestFlight
  build.
