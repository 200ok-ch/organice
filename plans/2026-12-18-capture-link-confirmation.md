# Confirm captures from links, drop the GitLab secret

## Context

On 2026-12-17 Qedix (a static analyzer vendor) sent 200ok a private
report about organice at `9d8dd958`. Assessment, with organice being a
frontend-only app that talks to the user's own storage:

1. **GitLab OAuth secret in the bundle.** CI builds
   `REACT_APP_GITLAB_SECRET` into the public JavaScript, and
   `createGitlabOAuth()` appends it as `clientSecret` to the authorization
   URL. GitLab ignores that parameter; the token exchange uses PKCE without
   a secret, and README already tells operators to create the application
   as non-confidential. The secret does nothing, and a single-page app
   cannot keep one. Not exploitable (codes only go to the registered
   redirect URI), but it should go.
2. **Captures from links are saved without asking.** Any page or mail can
   link to `/?captureFile=…&captureTemplateName=…&captureContent=…`. If the
   user is signed in to organice in that browser, organice inserts the
   text and syncs it to the user's storage straight away. The attack needs
   no 200ok server; it runs in the user's browser with the user's own
   credentials. Limits: the template name must exist, and it can only
   write, not read. Real, but low severity.
3. **Custom variable names become regular expressions.**
   `capture_template_substitution.js` builds `RegExp('%' + name, 'g')` from
   `captureVariable_<name>` parameters, and `String.replace` interprets `$&`,
   `$1` … in values. A crafted link can garble the captured text or make
   the regular expression very slow.

## Approach

1. Remove `extraAuthorizationParams.clientSecret` from the GitLab client,
   `REACT_APP_GITLAB_SECRET` from `.env.sample`, `bin/compile_and_upload.sh`,
   both GitHub workflows and README ("Deployment", GitLab). The test that
   expected `clientSecret` in the URL now expects it to be absent. After
   merging, the maintainers rotate the secret in the GitLab application and
   delete the repository secret.
2. In `insertPendingCapture`, a capture that came from a URL (no
   `nativeCaptureId`) is shown in a `window.confirm` dialog before it is
   inserted: template, target file and the text that will be added. Cancel
   discards it with a short message. Captures from the iOS app (Siri,
   Shortcuts) stay automatic: they come from the user's own phone, not from
   a link. `window.confirm` is already used for other confirmations in
   organice and works in installed PWAs. Prefilling the interactive capture
   editor instead was considered; it parses templates into structured
   fields and would change what URL captures produce, which is a larger
   change than this fix needs.
3. Substitute template variables literally (`split`/`join`), so names and
   values are never interpreted as patterns.

Docs: README "Capture templates" says that organice asks before saving a
capture from a link; changelog entry under `** Fixed`.

## Files

- `src/sync_backend_clients/gitlab_sync_backend_client.js` and its test
- `.env.sample`, `bin/compile_and_upload.sh`, `.github/workflows/ci.yml`,
  `.github/workflows/testflight.yml`, `README.org`
- `src/actions/org.js`, `src/actions/org.unit.test.js`
- `src/lib/capture_template_substitution.js` and a unit test
- `e2e/tests/authenticated/capture-target-sync.spec.js` (accept the dialog;
  new case: dismissing it leaves the files unchanged)
- `changelog.org`

## Verification

- `yarn test` (unit), `yarn lint`.
- The capture e2e spec in Chromium, one run.
- `yarn start`, then open a capture link in the browser: the dialog
  appears, OK saves, Cancel leaves the file alone. Screenshot for the PR.
