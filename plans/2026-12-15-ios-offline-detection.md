# Detect being offline in the iOS app

## Context

Started in airplane mode, the iOS app shows "Syncing ...". `sync` does
nothing while `base.online` is false, so the app believed it was online.
That value comes from `navigator.onLine`. WebKit derives it inside the
sandboxed web content process and falls back to `true` when the state is
unknown, so `true` does not prove that there is a connection.

## Approach

- In the iOS app, read the network status with `@capacitor/network`,
  which asks iOS from the app process. Browsers keep `navigator.onLine`.
- The plugin is asynchronous and the first syncs start on mount. Read the
  status before the first render, as is done for the local file copies. If
  the plugin fails or takes longer than a second, use `navigator.onLine`.
- Follow changes through the plugin's `networkStatusChange` event instead
  of the window's `online` and `offline` events. Sync only when the status
  changes from offline to online, after the existing grace period.

Not covered: the PWA on iOS, which has nothing but `navigator.onLine`.

## Files

- `src/lib/network_status.js` (new, with tests)
- `src/lib/initial_setup.js`, `src/App.js`, `src/index.js`
- `package.json`, `yarn.lock`, `ios/App/CapApp-SPM/Package.swift`
- `changelog.org`

## Verification

- Unit tests for reading the status, the fallbacks and the transitions.
- Build the iOS app with the plugin.
- By hand on an iPhone: start in airplane mode, then turn it off. The
  simulator has no airplane mode.
