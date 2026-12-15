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
- `plans/`: the design log, one plan per larger change and per feature
  that users can see.

`bin/compile_doc.sh` joins `README.org`, `WIKI.org`, `CONTRIBUTING.org`,
`AI_POLICY.org` and `CODE_OF_CONDUCT.md` into the documentation published at
<https://organice.200ok.ch/documentation.html>. Links between these
files therefore use `CUSTOM_ID` anchors; keep existing anchors stable.

Where organice implements a feature of Emacs Org mode, the
[Org manual](https://orgmode.org/manual/) defines the expected
behaviour.

## Documenting a new feature

The tutorial `sample.org` is where users learn a feature. `README.org`
describes each feature briefly and is the reference for what the
tutorial cannot show: setup, sync back-ends, limits, and what happens
when something fails. A feature that is only in `README.org` counts as
undocumented.

Every feature that users can see has a plan in `plans/` with a part
"Documentation": the section in `sample.org` (its header, where it
goes, its example content), the section in `README.org`, and the
changelog entry. Commit the plan before the code.

The pull request of the feature documents it in these places:

1. `sample.org`:
   - A feature of its own gets its own header next to related features,
     with example content made for it and a sentence that tells the
     user what to do.
   - When the sample cannot show the feature (it needs signing in, a
     sync back-end or the iOS app), its section says in a few sentences
     what it does and where to find it, with an example header where
     one helps. Its e2e test goes to `e2e/tests/authenticated/` when
     the WebDAV mock can show it.
   - A variation of an existing feature extends that feature's section,
     with an example of its own under it (a new subheader, or a line in
     the existing example made for it).
   - In every case, the examples are there to be used up: trying the
     feature must not change a header that the rest of the tutorial or
     another test relies on.
   - An entry in a list of icons or shortcuts names the action in a few
     words and points to the section. It is never the documentation
     itself.
   - Don't hard-wrap the text; organice doesn't reflow it.
2. An e2e test in `e2e/tests/` that does what the section tells the
   user to do, on its example content, and checks what the section
   says happens. Removing the examples or changing the behaviour then
   fails a test.
3. `README.org`: describe the feature in the section it belongs to and
   give a new section a `CUSTOM_ID`. Settings, in-buffer options and
   themes go under "Customization".
4. `changelog.org`: add an entry under a heading for today's date
   (`* [2026-12-13 Sun]`), in the group `** Added`, `** Changed` or
   `** Fixed`, written for users, with a link to the pull request.
   Users see a gift icon in the app for new entries. No hard wraps
   here either.

Say what organice does, not which Org options, properties or variables
it leaves out. Only when users would otherwise lose data or be misled,
say so in one sentence in the feature's section in `README.org`.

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
