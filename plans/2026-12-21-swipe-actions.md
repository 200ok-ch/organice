# Swipe actions on headers, rebuilt to the iOS model

## Context

Swiping a header is hand-built in `Header`: swipe right advances the
TODO state, swipe left removes the header. It has these problems:

- Whether releasing triggers the action depends on where on the screen
  the swipe started (`currentDragX >= 2 * dragStartX`), while the
  background turns green or red at a fixed 80 px. Colour and action
  disagree.
- A swipe that starts at the left screen edge works best, although that
  edge belongs to the back gesture of iOS.
- A horizontal swipe can still scroll the page, and can be cancelled
  halfway by vertical movement.
- Archiving (PR #1164) is hidden behind a long-press on the refile icon.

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
- The swipe rebuild is its own pull request. Haptic feedback (PR #1168)
  depends on it.

## The stack of pull requests

Merge order, each one based on the one before:

| # | Branch | Base | Content |
|---|--------|------|---------|
| #1165 | `fix/undo-across-files` | `master` | Undo across files |
| #1164 | `feat/archive-subtree` | `fix/undo-across-files` | Archive a subtree |
| new | `feat/swipe-actions` | `feat/archive-subtree` | This plan |
| #1168 | `add-haptic-feedback-swipe-actions` | `feat/swipe-actions` (was `master`) | Haptic feedback |

Keeping them up to date:

- Branches are updated by merging the base branch into them, not by
  rebasing, so that nothing is force-pushed.
- State on 2026-12-21: #1165, #1164, #1166 and #1168 contain current
  `master` and pass CI. #1168 conflicts with #1164 (`README.org`,
  `HeaderActionDrawer/index.js`); this is resolved when #1168 is put on
  top of `feat/swipe-actions`.
- Changelog: #1165 and #1164 had their entries under the heading of
  2026-12-14, which is already released with the entry of #1162. Their
  entries move to `* [2026-12-21 Mon]`. Every pull request of the stack
  adds its entries under this heading, each with its own PR link.
- #1166 (`fix/ios-offline-detection`) is not part of the stack. It and
  #1168 both add a Capacitor plugin and conflict in
  `ios/App/CapApp-SPM/Package.swift` and `changelog.org`. Whichever is
  merged second takes both plugin lines and both changelog entries.

## Behaviour

### Gesture model

One pure module, `src/lib/swipe_gesture.js`, decides everything. It
gets the start point, the current point, timestamps, the row width and
whether the row was open at the start, and returns the offset of the
row and one state. The component only renders that state. Colour, icon,
action (and later the haptic tick) all follow the same state, so they
cannot disagree.

- **Direction lock.** Nothing happens until the pointer has moved
  10 px. Then the gesture is horizontal if `|dx| > |dy|`, otherwise it
  is not a swipe and the page scrolls. The decision is made once and
  held until release. After a horizontal lock the page does not scroll
  (`touch-action: pan-y` on the header, `preventDefault` on
  `touchmove`, which needs a non-passive listener).
- **Left edge.** A touch that starts within 20 px of the left edge of
  the viewport does not start a swipe (back gesture of iOS). This does
  not apply to the mouse.
- **The row follows the pointer** 1:1, measured from where the gesture
  started, not from the screen edge.
- Disabled headers (`shouldDisableActions`) and swipes that start in a
  table do not swipe, as today.

### Swipe right: advance the TODO state

- Armed when the row is at least `ADVANCE_DISTANCE` = 100 px to the
  right, at most 40 % of the row width.
- Armed: the background snaps to green (no fade tied to the distance),
  the check icon is shown enlarged. Moving back un-arms.
- Release while armed: advance the TODO state, the row springs back.
  Release before: the row springs back, nothing happens.
- A row that is open (see below) closes on a swipe right and does not
  advance in the same gesture.

### Swipe left: Archive and Delete

Two buttons sit behind the right edge of the row, 72 px each, with icon
and label: **Archive** (inner, neutral colour of the theme) and
**Delete** (outer, at the screen edge, red).

- While dragging, the buttons are uncovered as the row moves.
- Release at 72 px or more (half of the buttons), or a flick to the
  left (faster than 0.5 px/ms and at least 30 px): the row stays
  **open** at 144 px. Release before that: it closes.
- **Full swipe.** At `clamp(0.55 × row width, 200 px, 280 px)` the
  swipe is armed for Delete: the Delete button grows over the whole
  uncovered area, Archive disappears. Moving back un-arms. Release
  while armed deletes with the existing slide-out and collapse
  animation. Speed alone never deletes.
- **Open row.**
  - Tap Delete: deletes, same animation.
  - Tap Archive: calls `syncBackend.archiveHeader(path, headerId)`, the
    action of PR #1164, unchanged. While its promise is pending, the
    Archive button shows a spinner and both buttons ignore taps. On
    `true` the header is gone from the store. On `false` the row
    closes; the action has already shown "Not archived. …".
  - Only one row is open at a time. The id of the open row lives in
    the state of `HeaderList`.
  - The row closes on: a tap on the row or anywhere outside the
    buttons, scrolling, a swipe right on it, the start of a swipe on
    another row, the start of a long-press reorder, and when the
    selected header changes. A tap that closes a row does nothing
    else: it does not select or toggle the header.
- The buttons are `<button>` elements with `aria-label`; they cannot be
  focused while the row is closed.

### Unchanged

- Long-press on the refile icon still archives (route for desktop).
- Long-press reorder: a movement of more than 8 px cancels the
  long-press as today, so swipe and reorder do not collide.
- Undo for deleting and archiving.
- Animations stay on `react-motion`; no new dependency. With
  `prefers-reduced-motion: reduce`, the row does not slide: it jumps to
  its position, and a deleted header is removed at once.

## Files to change

- `src/lib/swipe_gesture.js` (new), `src/lib/swipe_gesture.unit.test.js`
  (new): constants, direction lock, state from positions, what a
  release does (`advance`, `delete`, `open`, `close`).
- `src/components/OrgFile/components/Header/index.js`,
  `stylesheet.css`: use the module, render the buttons, pending state
  of Archive, remove the old rule and
  `SWIPE_ACTION_ACTIVATION_DISTANCE`.
- `src/components/OrgFile/components/HeaderList/index.js`: the open
  row, closing it.
- `e2e/helpers/gestures.js`: the swipe helper works with distances from
  the start; a way to swipe a given distance.
- `e2e/tests/org-file/swipe-actions.spec.js` (new); adapt
  `remove-header.spec.js`, `todo-cycling.spec.js` and every other spec
  that swipes.
- `sample.org`, `README.org`, `changelog.org`.

## Documentation

- `sample.org`: the lines on swiping right ("until the background turns
  green") and on removing a header (swipe left: short for the buttons,
  all the way to delete), and the section "Archiving" (swipe left and
  tap Archive; the long-press on the refile icon stays as the second
  way). No hard wraps.
- `README.org`: "Archiving" names the swipe first. Describe the swipe
  actions where the header gestures are described, with a `CUSTOM_ID`
  if it is a new section. Existing anchors stay.
- `changelog.org`, under `* [2026-12-21 Mon]`: `** Changed`, "Swiping a
  header left shows Archive and Delete", and that a swipe now counts
  from where it starts. The PR link follows once the PR exists.

## Verification

- Unit tests of `swipe_gesture.js` for every rule above, including the
  boundaries (99/100 px, 71/72 px, the three ranges of the full swipe
  distance, flick, edge start, vertical lock, open row).
- e2e, Chromium locally, the full matrix in CI:
  - a swipe right advances from any start position, and does not below
    100 px;
  - a short swipe left opens the row and shows both buttons;
  - Delete by tap and by full swipe; Archive by tap in the sample
    (header gone, "Archived");
  - a tap elsewhere closes the row without selecting; opening a second
    row closes the first;
  - the existing specs that swipe still pass.
- `yarn test`, eslint and the e2e specs named above pass. Rules for
  local e2e runs: `AGENTS.md`.
- Not verifiable here: the feel on a phone, and that the page does not
  scroll during a horizontal swipe on iOS. That needs a TestFlight
  build.

## Changes during implementation

- **State names for the haptic tick.** `SWIPE_STATES` in
  `src/lib/swipe_gesture.js`: `pending`, `scrolling`, `swiping`,
  `advance-armed`, `delete-armed`. `becameArmed(previous, next)` is true
  each time a gesture enters one of the armed states.
- **Direction lock.** Locks once `max(|dx|, |dy|)` reaches 10 px; a
  diagonal movement (`|dx| = |dy|`) counts as vertical.
- **Distances** of the advance and the full swipe are rounded to whole
  px (0.55 × 400 is 220.00000000000003, which made 220 px not arm).
- **Flick** speed is measured over the last 100 ms before the release.
  A pointer held still for longer is no flick.
- **Swipe right on an open row** closes it on release whenever the net
  movement is to the right, however short.
- **A swipe can start on the buttons** of an open row and moves the
  row, as in iOS Mail; only a tap on a button runs it. Without this, a
  full swipe that started near the right edge of an open row did
  nothing and selected the header.
- **The click after a mouse swipe is swallowed**, so a swipe no longer
  selects the header. Otherwise the selection change would close a row
  right after it opened with the mouse. `HeaderList` swallows the click
  that follows the end of the gesture (within 1 s, reset by the next
  real press); the mouse events that browsers emulate after a tap do
  not reset it (`sourceCapabilities.firesTouchEvents`, otherwise 1 s
  after the last touch).
- **Closing on scrolling** is any `scroll` event (capture on `window`)
  while a row is open, plus a touch on the open row that locks
  vertical.
- **Closing on scrolling, narrowed (CI).** Firefox failed and flaked on
  taps on an open row (#1168 "tapping Archive does not tick", #1169
  "closes on a tap on the row"): Playwright's `click()` scrolls its
  target into view first; in Firefox that scrolled something, and the
  row closed before the click, so the click went to the closed row
  (read from the code and the Playwright log, not reproduced: Firefox
  runs only in CI). Now a `scroll` event closes the row
  only when the row's viewport top (`getBoundingClientRect().top`,
  remembered when it opens) has moved by more than
  `SCROLL_CLOSE_DISTANCE` (10 px, `src/lib/swipe_gesture.js`). Scroll
  events of elements that do not move the row, sideways scrolling and
  sub-pixel jitter leave it open. The remembered top is cleared
  whenever the row closes; a row without element closes. The vertical
  lock of a touch on the open row still closes it at once. The e2e
  specs tap an open row, its buttons and other headers with `tap`
  (dispatched events, no scrolling) instead of `click()`, and `swipe`
  scrolls a header into view only when it is not in the viewport from
  top to bottom (an open row sticks out on the left).
- **Pending archive.** The buttons get `aria-disabled` and ignore taps
  instead of `disabled`: disabled buttons swallow the mouse events in
  some browsers, which would bypass the closing logic.
- **Colours** are fixed, not from the theme, with white text: Delete
  `#d32f2f` (contrast 4.98:1), armed advance `#008000` (5.14:1),
  Archive `#5f6b7a` (5.43:1); before it is armed, the advance
  background stays grey `--base2`. The theme colours first used (white
  on `--red` and `--green`, `--base3` on `--base01`) fell to 2.0–4.2:1
  in Smyck, One Dark, One Light and Code Dark, and Archive to 3.4:1 in
  One Dark (review).
- **Taps that start no swipe.** While Archive is pending, a press on
  the row starts no swipe; its click is swallowed, so the tap does not
  select or toggle the header and the row stays open until the promise
  settles. A tap on an open row where no swipe can start (a table, the
  left screen edge) closes the row and does nothing else, like a tap
  elsewhere on the row: before, it went to the table and left the row
  open (review).
- **README anchor** is `swipe_actions`, like most anchors there.
- **sample.org** got no new example header: the text points to the
  existing headers, so that other specs that count headers are not
  affected.
- **e2e: "Archived"** is not asserted after tapping Archive in the
  sample. The sample does not show the loading message, neither for
  the swipe nor for the long-press on the refile icon (existing
  behaviour); the spec checks that the header is gone.
- **Archiving only through the swipe** (owner, 2026-12-21). The
  long-press on the refile icon that #1164 added is removed; the icon
  only opens the refile dialog. The first point of "Unchanged" and the
  "second way" under "Documentation" no longer hold. The long-press code
  of the action drawer stays for the plus icon (duplicate), with the
  fixes of #1164. The tests that archived through the long-press now
  swipe left and tap Archive; those of the long-press itself use the
  plus icon. The changelog entry of #1164 names the swipe.

## Follow-up: haptic feedback (PR #1168)

After this branch is reviewed:

- Merge `feat/swipe-actions` into `add-haptic-feedback-swipe-actions`
  and set the base of #1168 to `feat/swipe-actions`.
- Remove `src/lib/swipe_action.js` and its test. The swipe tick fires
  when the state of `swipe_gesture.js` becomes armed (advance or
  delete), light, each time it becomes armed. No tick when a row snaps
  open, and none for a tap on Archive or Delete.
- The long-press tick of the action drawer moves into the timer of
  `startLongPress`, which #1164 introduced.
- The ticks for picking up and dropping a header stay as they are.
- Update the e2e spec, `README.org`, `sample.org`, the changelog entry
  and `plans/2026-12-21-haptic-feedback.md`.
