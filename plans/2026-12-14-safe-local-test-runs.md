# Make local test runs safe for the machine

## Context

On 2026-12-14 a 64 GB, 18-core Mac lost its login session while agents ran the
organice tests. The kernel started killing processes for memory reasons at
13:21:59 and `watchdogd` killed the WindowServer at 13:29:54. The trigger was
never proven (27 GB was still available), but the load beforehand was clear:

1. `playwright.config.js` sets `workers` only under CI. Locally Playwright
   used 9 workers (half of 18 cores).
2. The runs covered all five browser projects, including `webkit` and
   `Mobile Safari`, partly with `--repeat-each=10`. The system log shows
   about 65 process spawns per second and about 12,000 warnings for WebKit
   GPU processes over their memory limit.
3. An implementing subagent and two reviewing subagents ran e2e tests in the
   same worktree; nothing limits concurrent runs.
4. Jest sets no `maxWorkers`, so it uses one worker per core minus one.
5. Every checkout uses port 3000 with `reuseExistingServer: true`, so a run
   attaches to whatever dev server answers there, which can be the server of
   another worktree. The tests then exercise the wrong code.

Decisions taken with munen:

- Only built-in Playwright and Jest configuration. No custom watchdog, no
  lock file, no host-specific reading of free memory.
- Fixed low caps instead of percentages (the built-in percentages refer to
  total cores, not available ones).
- Locally Chromium only; the full browser matrix runs in CI or on request.
- Each checkout gets its own port, derived from its path, independent of
  Paseo or any other harness.

## Approach

### 1. Port per checkout (`playwright.config.js`, `package.json`)

- Derive the port from the directory of `playwright.config.js`: a hash of
  the absolute path (Node's built-in `crypto`), mapped to 3100-3999. The
  value must be deterministic, because Playwright loads the config in the
  runner and again in every worker; a random port would differ per process.
- `E2E_PORT` overrides the derived port (for the rare hash collision).
- `use.baseURL` and `webServer.url` use that port. The same scheme applies
  in CI, so there is one code path.
- `reuseExistingServer: false` everywhere. A run only ever talks to the
  server it started from its own checkout. A second run in the same checkout
  finds the port taken and is refused by Playwright; that is the wanted
  behaviour (one e2e run per checkout).
- The `start` script hard-codes `--port 3000`. Change it to
  `--port ${PORT:-3000}` and let `webServer` pass `env: { PORT }`. Check
  `Procfile`, `Dockerfile`, `docker-compose.yml` and the README for a
  conflict with an existing meaning of `PORT`; if there is one, use a
  dedicated command in `webServer.command` instead. `yarn start` without
  `PORT` must still serve on port 3000.
- `e2e/tests/authenticated/capture-target-sync.spec.js:109` hard-codes
  `http://localhost:3000` as the base of a `URL`; only path and query are
  used. Remove the dependency on the port. Search `e2e/` for further
  hard-coded ports.

### 2. Caps for Playwright (`playwright.config.js`)

- `workers: process.env.CI ? 4 : 2`. Correct the comment that says locally
  all cores are used.
- Projects: under CI or with `E2E_ALL=1` all six projects as today.
  Otherwise only `chromium` and `chromium-authenticated`. Locally
  `--project=webkit` then needs `E2E_ALL=1`, which is intended.
- `globalTimeout` for local runs only (CI keeps its job timeout): measure
  the local default run (2 workers, both Chromium projects) and set about
  three times that, rounded up to 5 minutes. It ends runaway
  `--repeat-each` loops.
  Measured: 84-87 s, so 5 minutes. With `E2E_ALL=1` the limit is 30
  minutes: 343 instead of 79 tests; this value is estimated, not measured,
  because a full local run is what this plan avoids.

### 3. Caps for Jest (`jest.config.json`)

- `maxWorkers: 2`. This also applies in CI (4 vCPUs, default 3); compare the
  CI duration of the Jest step with a recent run on `master` and note it in
  the pull request if it is noticeably slower.
- `workerIdleMemoryLimit: "1GB"` if the suite passes unchanged with it;
  leave it out and say so if it causes failures or restarts in a healthy run.

### 4. Documentation

Not visible to users, so no `changelog.org` entry.

- `README.org` "E2E Tests" and `e2e/README.org` "Running Tests": the local
  default (Chromium, 2 workers, own port, own server), `E2E_ALL=1`,
  `E2E_PORT`, and that a second run in the same checkout is refused.
- `AGENTS.md`: a short "Running tests" section. One e2e run at a time per
  checkout; when the port is taken, wait and retry, never kill the process
  that holds it; the full browser matrix belongs to CI; no `--repeat-each`
  above 3 locally; subagents do not run e2e tests in parallel.

## Files to change

- `playwright.config.js`
- `jest.config.json`
- `package.json` (`start` script)
- `e2e/tests/authenticated/capture-target-sync.spec.js`
- `README.org`, `e2e/README.org`, `AGENTS.md`

## Verification

All local verification stays within the new limits: Chromium only, at most
one e2e run at a time, no `--repeat-each`. Before each e2e run check that no
other Playwright run is active on the machine (`pgrep -fl playwright`).

1. `yarn test` passes; Jest reports at most 2 workers.
2. `yarn eslint` and `yarn prettier-eslint --list-different` are clean.
3. `npx playwright test --list` locally lists only `chromium` and
   `chromium-authenticated`; with `E2E_ALL=1` and with `CI=1` all six.
4. `yarn test:e2e` locally passes on the derived port with 2 workers, and
   the dev server it starts is the one from this checkout.
5. While that run is active, a second `yarn test:e2e` in the same checkout is
   refused with Playwright's port-in-use error and starts no browsers.
6. With an unrelated server listening on port 3000, the run still uses its
   own port.
7. `yarn start` without `PORT` serves on port 3000.
8. CI is green on the pull request for all six e2e jobs.

## After review

- `E2E_ALL` only counts when it is `1`.
- A refused second run still clears `test-results/` of the active run
  (Playwright clears the output folder before it starts the web server), and
  a killed run can leave its dev server on the port. Both are documented with
  what to do; no code was added for them.
