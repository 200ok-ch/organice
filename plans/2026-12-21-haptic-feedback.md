# Haptic feedback for long-press and swipe gestures

## Context

Three gestures take effect at a moment the user cannot see well, because
a finger covers the header or because the app waits for a timer:

- A long-press on a header picks it up for reordering.
- A long-press on the plus icon of the header action drawer duplicates
  the header.
- A swipe has gone far enough that letting go advances the TODO state
  (right) or deletes the header (all the way left).

Native apps confirm these moments with a short vibration: iOS when it
lifts a row, Android on every long-press, Apple Mail and Gmail when a
swipe reaches the point where letting go archives or deletes.

Decision (munen, 2026-12-21): vibrate for these gestures, without a
setting. Users turn vibration off in the settings of the phone.

## What vibrates

| Moment | Where | Style |
|--------|-------|-------|
| Header picked up | `HeaderList.startDrag` | medium |
| Header dropped in a new place | `HeaderList.finishDrag` | light |
| Long-press on a drawer icon takes effect | timer in `HeaderActionDrawer.startLongPress` | medium |
| Swipe becomes armed: letting go now advances or deletes | `Header.handlePointerMove` | light |

- The swipe uses `becameArmed` of `src/lib/swipe_gesture.js` (pull
  request #1169), so vibration, colour and action follow the same state.
  Moving back and going far enough again vibrates again. Opening the
  buttons Archive and Delete, tapping them and letting go don't vibrate:
  the user sees what they do.
- A header dropped where it already is doesn't vibrate a second time.
  `isHeaderInPlace` in `src/lib/org_utils.js` tells: headers are only
  dropped next to headers of the same level, so a header is in place
  when its subtree and the subtree of the target already touch.

## `src/lib/haptics.js`

`hapticImpact(style)` is the only place that knows the platforms:

- iOS app: `Haptics.impact` of `@capacitor/haptics`.
- Browsers with `navigator.vibrate` (Chrome on Android): 10 ms for
  light, 20 ms for medium. Chrome ignores the call until the first tap
  on the page.
- Elsewhere, for example Safari on iOS: nothing.

It never throws and never rejects, so that it cannot break a gesture.

The two lines for the plugin in `ios/App/CapApp-SPM/Package.swift` were
added by hand, because the Capacitor CLI needs a newer Node than the
development machine has. `yarn ios:sync` writes the file again for every
TestFlight build.

## Discarded

- A hidden `<input switch>` to make Safari on iOS vibrate: a workaround
  that relies on a side effect.
- The web fallback of `@capacitor/haptics`: it loads its code on first
  use, so the first vibration could come late.
- Moving the logic of the reducer for `MOVE_HEADER_TO_POSITION` to
  `org_utils.js` to compare the headers before and after a drop: far
  more code than `isHeaderInPlace` for the same answer.

## Documentation

- `sample.org`: section "Vibration for gestures" after "Archiving", with
  an example header to swipe. Desktop browsers and Safari on iOS can't
  vibrate, so the section says where it works.
- `README.org`: section "Haptic feedback" (`haptic_feedback`) after
  "Archiving": what vibrates, where, and how to turn it off.
- `changelog.org`: entry under `* [2026-12-21 Mon]`, `** Added`.

## Verification

- `src/lib/haptics.unit.test.js`: both styles in the app and in the
  browser, no vibration API, and failures of both.
- `src/lib/org_utils.unit.test.js`: `isHeaderInPlace`.
- `e2e/tests/org-file/haptic-feedback.spec.js` records the calls of a
  stubbed `navigator.vibrate` for every moment in the table, and checks
  that a drop in place and the buttons Archive and Delete add none.
- Not tested: how it feels on an iPhone. That needs a TestFlight build.
