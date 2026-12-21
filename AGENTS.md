# Instructions for AI coding agents

## Workflow

Always work in a pull request: commit on a branch, push it, and open a
pull request against `master`.

## Running tests

The test configuration limits the load on the machine: Jest and
Playwright use 2 workers, and `yarn test:e2e` runs only Chromium on a
port of its own checkout. Keep it that way:

- Run one e2e run at a time per checkout, and check with
  `pgrep -fl playwright` before you start one: a refused run still
  clears `test-results/` of the active run. When a run is refused
  because the port is already used, wait and retry. Never kill the
  process that holds the port. If the port stays taken although no
  Playwright run is active, set `E2E_PORT` to another port and tell
  the user.
- The full browser matrix (`E2E_ALL=1`, `firefox`, `webkit`,
  `Mobile Chrome`, `Mobile Safari`) belongs to CI.
- Locally, use `--repeat-each` with at most 3, and only for single
  spec files.
- Subagents don't run e2e tests in parallel with each other or with
  you.

## Where things are documented

Read the part that covers your task before you change code.

- `README.org`: what organice does and how it is used ("Usage",
  "Customization", "iOS app", "Capture templates"); how to set it up,
  run it, test it on desktop and smartphone, and debug tests
  ("Development"); how to deploy it and configure the sync back-ends
  ("Deployment").
- `CONTRIBUTING.org`: how issues are handled, the development workflow,
  the definition of done, the clean code guidelines, what CI runs for
  which files, and how to build the iOS app.
- `WIKI.org`: FAQ on the sync back-ends (Dropbox, WebDAV with its CORS
  gotchas, Nextcloud), habits and local files; the architecture
  decision records with their template.
- `e2e/README.org`: how to run and write the Playwright tests, the
  `sample` fixture and the helpers, and the WebDAV mock for
  authenticated tests.
- `sample.org`: the interactive tutorial that users open at `/sample`.
  It shows the features with examples to try.
- `changelog.org`: all changes that are visible to users, by date.
- `contrib/*/README.*`: setups from the community (Caddy, nginx,
  Traefik, Kubernetes, Nextcloud, Android, PinePhone).
- `.env.sample`: the environment variables of the build.
- `plans/`: the design log, one plan per larger change.

`bin/compile_doc.sh` joins `README.org`, `WIKI.org`, `CONTRIBUTING.org`,
`AI_POLICY.org` and `CODE_OF_CONDUCT.md` into the documentation published at
<https://organice.200ok.ch/documentation.html>. Links between these
files therefore use `CUSTOM_ID` anchors; keep existing anchors stable.

Where organice implements a feature of Emacs Org mode, the
[Org manual](https://orgmode.org/manual/) defines the expected
behaviour.

## Documenting a new feature

A feature that users can see is documented in the same pull request, in
these places:

1. `sample.org`: add the feature where related features are shown, as a
   working example that users can try, with a short explanation of what
   to do. Don't hard-wrap the text; organice doesn't reflow it.
2. An e2e test in `e2e/tests/` for what you added to `sample.org`. The
   tests cover what the tutorial documents.
3. `README.org`: describe the feature in the section it belongs to and
   give a new section a `CUSTOM_ID`. Settings, in-buffer options and
   themes go under "Customization".
4. `changelog.org`: add an entry under a heading for today's date
   (`* [2026-12-13 Sun]`), in the group `** Added`, `** Changed` or
   `** Fixed`, written for users, with a link to the pull request.
   Users see a gift icon in the app for new entries. No hard wraps
   here either.

Also, where it applies:

- `WIKI.org` for a question users will ask, or a gotcha of a sync
  back-end.
- An architecture decision record in `WIKI.org` for a substantial
  change to the architecture.
- `.env.sample` and "Deployment" in `README.org` for a new environment
  variable.
- `CONTRIBUTING.org` and `bin/ci_changes.sh` together, when a new kind
  of file should not trigger the tests or a deploy.

A bug fix needs the `changelog.org` entry and a test, usually nothing
more.

## Changelog entries

Start with the title (`***`) alone; add points (`-`) only when it is not
enough. Limits for title and points together, not counting the lines
with links to the pull request or issue and with thanks:

- Fix, or feature of up to 100 changed lines: 25 words, 1 point.
- Larger feature, or a change users have to react to: 40 words, 2 points.
- New sync back-end, view or app: 60 words, 3 points.

Changed lines are code without tests and documentation. Don't split a
change into several entries to stay within the limits.

The entry says what users can do now or what works again. How to use it
belongs in `sample.org`; setup, limits and failures in `README.org`; the
cause of a bug and how the change works in the pull request.

Two entries of the maintainer, a fix and a larger feature:

```org
*** When opening an Org file, show it from the top
    - PR: https://github.com/200ok-ch/organice/pull/878
*** Add 'dark mode' next to 'light mode' as a setting.
    - Both themes are based on the popular Solarized color palette.
    - PR: https://github.com/200ok-ch/organice/pull/527
```
