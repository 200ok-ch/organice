# Conditional writes

## Context

Before a push, organice asks the server when the file was last modified
and compares that with `lastSyncAt`, the time of the browser's clock at
the last sync plus 5 seconds (`doSync` in `src/actions/org.js`,
`pushContents` in `src/actions/sync_backend.js`). Then it uploads
unconditionally. This goes wrong in three ways:

- A change made elsewhere between the check and the upload, or within
  the 5 seconds, is overwritten silently.
- A push that organice gave up on can reach the server after a newer
  push and overwrite it.
- When the server's clock is more than 5 seconds ahead of the browser's,
  organice reports a conflict that does not exist: the suspected cause
  of the open part of issue #1125.

Decision (munen, 2026-12-22): conditional writes. The server replaces
the file only if it still is the version organice knows; otherwise
organice shows the existing conflict dialog. Stacked on #1165, #1164,
#1169 and #1168; closes a gap named in `2026-12-14-archive-subtree.md`.

## What the back-ends offer

| | Dropbox | WebDAV | GitLab | Forgejo |
|---|---|---|---|---|
| Version | `rev` | ETag | last commit of the file | blob `sha` |
| From a download | `result.rev` | `getetag` of the `stat` before the GET | header `x-gitlab-last-commit-id` | `sha` |
| From an upload | `result.rev` | not reliable, see below | commit `id` | `content.sha` |
| Update | `mode: {'.tag': 'update', update: rev}` | `If-Match: "<etag>"` | `last_commit_id` in the action | `sha` in the PUT |
| Create | `mode: add` | `If-None-Match: *` | action `create` | POST |
| Refusal of an update | 409, `error.error.reason` has the tag `conflict` | 412 | 400, "The file has changed since you started editing it" | 409 |
| Refusal of a create | 409, as above | 412; the library returns `false` | 400 | 422 |
| Library call | `filesUpload`, SDK 10.31.0 | `putFileContents` with `headers`, or `overwrite: false`; webdav 5.12.0 | `POST /repository/commits` | `/contents/{path}` |
| Sources | [1] | [2] [3] | [4] | [5] |

- **Dropbox:** `autorename` must become `false`, or a refused update
  creates a "conflicted copy". `strict_conflict` stays `false`: uploading
  contents that the server already has is then no conflict, but a file
  deleted right before the upload is created again.
- **GitLab** compares before it commits; the documentation does not
  promise that both are one atomic step.
- **Forgejo:** organice sends the `sha` today, but fetches it right
  before the PUT, so it never protects anything.

WebDAV cannot always do it:

| Case | What happens |
|---|---|
| CORS does not allow `If-Match` | The browser blocks the upload. `If-Match` is not a safelisted request header [6], and the configurations in `doc/webdav`, `WIKI.org` (haproxy) and `contrib` (nginx) do not list it. Nextcloud with the app WebAppPassword allows it [7]. |
| No ETag (nginx with `nginx-dav-ext-module` [8]) | There is no version to send. |
| Weak ETag (`W/"..."`) | `If-Match` never matches a weak ETag [2]. Apache sends one in the first second after a write [9]. |
| Server ignores `If-Match` (Go's `x/net/webdav`, e.g. `hacdias/webdav` [10]) | The upload is accepted. organice cannot notice. |

Checked with Apache 2.4.72 and `doc/webdav/webdav.conf`: a current ETag
gives 204, an old, wrong or weak one 412, `If-None-Match: *` on an
existing file 412. The answer to a PUT has no ETag.

## Approach

### 1. Remember the text of the last sync, not its version

Storing the version of the last upload does not work for WebDAV: Apache
does not return the ETag of an upload, and where a server does, the
browser hides it unless the server exposes the header [6]. Asking for it
afterwards can return the ETag of somebody else's write, which organice
would then overwrite.

So organice keeps `syncedContents` per file: the text the server had
after the last pull or push. Every sync downloads the file anyway.

- The file changed on the server when the downloaded text differs from
  `syncedContents`. No clock is involved, and this works the same on all
  back-ends, also on those without versions.
- The version that came with this download is the condition of the
  upload. It is passed along within one sync and never stored.

With WebDAV, `stat` runs before the GET, as today: if the file changes in
between, the upload is refused, never wrongly accepted.

`syncedContents` lives next to `isDirty` and `lastSyncAt` in
`files[path]` and in the IndexedDB record. One action,
`markSynced(path, contents)`, sets it together with `lastSyncAt` (now,
without the 5 seconds) and replaces every `setLastSyncAt` call but the
one that restores a local copy:

| When | `syncedContents` |
|---|---|
| Download, pull, refresh of the archive file | downloaded text, as received |
| Push, also of an archived header; archive file created | pushed text |
| Local copy restored | from the record |
| Undo, redo | kept, like `lastSyncAt` (`keepSyncState`) |
| Refile, capture, other edits | unchanged; the changed files are dirty |

`createFile` in the file browser stops setting `lastSyncAt`, as the file
is not loaded. Text is compared after encoding it as UTF-8 and back, so
that half an emoji does not look like a change.

**Existing users.** Local copies from before the update have no
`syncedContents`. The first sync pulls such a file if it has no unsynced
changes, else it uses the time comparison once more. `lastSyncAt` stays
for this and for the dialog; the 5 seconds are gone everywhere else.

### 2. One sync

1. Download text, version and modification time (as today).
2. No unsynced changes: pull if the text differs from `syncedContents`,
   else nothing to sync.
3. Unsynced changes and the server already has exactly this text (an
   earlier push arrived although it seemed to fail): mark as synced.
4. Unsynced changes and the server's text is `syncedContents`: upload
   with the version. Else show the conflict dialog.
5. The server refuses the upload: the client rejects with
   `FileChangedError`. `doSync` queues the sync again, as after any
   failed push, but without an error message. That sync ends in step 3
   or 4, so there is one path to the dialog. A refusal that a client
   does not recognise only shows an error first.

| Requests per sync | Dropbox | WebDAV | GitLab | Forgejo |
|---|---|---|---|---|
| Push, today | 2 | 3 | 3 | 3 |
| Push, new | 2 | 3 | 3 | 2 |
| Nothing to push, today and new | 1 | 2 | 2 | 1 |

A metadata request for clean files would save transfer, not requests:
left out.

### 3. WebDAV without conditions

The client decides per upload; the store does not know about it.

- No ETag, or a weak one: upload without a condition.
- The conditional upload fails with a network error: request the `stat`
  with an `If-Match` header, then without. If only the second one is
  answered, CORS blocks the header. Upload without conditions until
  organice is loaded again, and log a warning that links to the FAQ.
- 412, but the ETag on the server is still the one that was sent: the
  server cannot compare its own ETags. Same fallback.

Then the time between download and upload and pushes that arrive late
stay unprotected, as today; the tolerance and the clocks are gone there
too.

A new file is created only after `stat` says that there is none, plus
`If-None-Match: *` where allowed. The two callers of `createFile` that
mean "overwrite" (`pushBackup`, the settings file) use `updateFile`
without a version, which stays unconditional.

### 4. The conflict dialog

- **"Overwrite server version"** covers the version the dialog is about.
  The dialog gets the server's text; the button sets it as
  `syncedContents` and starts a normal sync. If the file changed again
  since, organice asks again. `forceAction: 'push'` is removed.
- **"Pull latest version"** and **"Cancel"** work as today.
- **Deleted on the server:** as today, "File ... not found"; the changes
  stay unsynced and the file is not created again. **Recreated:** no
  conflict if the text is the same, else the dialog.

### 5. Interplay with the open pull requests

Simpler, all in `src/actions/sync_backend.js` (#1164):

- `markServerVersionAsNewer`, its two calls and the parameter
  `pushStartedAt` (lines 411, 413, 430, 441-444, 447, 463) go away: the
  store keeps the old `syncedContents`, so the next sync sees the pushed
  version as a change by itself.
- The `setLastSyncAt` before the second push (line 458) moves to the
  end. In return, `pushContents` gets a parameter: the text expected on
  the server, for the second push the text of the first.
- The time comparison in `pushContents` (lines 307-310) becomes a call
  of the check it shares with `doSync`.

What stays:

- The lock per file: without it, two pushes of organice itself would
  refuse each other and the user would be asked about their own edit.
- The check in `fetchFile` for files loaded or edited meanwhile: it
  protects the store, not the server.
- Refreshing the archive file first, pushing it before the source file,
  and pushing it again when the header was edited. Its separate first
  push when it has unsynced changes could go, but that has nothing to do
  with this change.
- Undo and refile push two files independently (#1165): one can be
  refused while the other goes through.

Follow-ups: the order of the pushes in two-file operations; not parsing
an unchanged archive file again, which would keep the undo history;
merging, with `syncedContents` as the common ancestor.

### 6. What users see

Nothing in normal use. The conflict dialog appears where a change was
overwritten silently before, also one from a second tab or device within
5 seconds. The false dialog from differing clocks is gone. Whether that
was the cause of #1125 is unconfirmed: ask the reporter to try again
after the deploy.

## Steps

Each is one commit or a few, with green tests.

1. `markSynced`, `syncedContents` in the store, the record and
   `keepSyncState`; nothing reads it yet.
2. `doSync` and `pushContents` compare texts; dialog button; archive
   code simplified. Fixes the clock problem and the tolerance.
3. Clients return `version`; `updateFile(path, contents, { version })`;
   `FileChangedError`; `doSync` and `pushContents` pass the version.
   Forgejo first, as it only has to stop fetching the `sha`.
4. GitLab.
5. Dropbox, with conditional create.
6. WebDAV with its fallbacks, conditional create, and the headers in the
   documented server configurations.
7. e2e tests, documentation, decision record, changelog.

Steps 3 to 7 could be a second pull request; 1 and 2 are useful alone.

## Files to change

- `src/actions/{org,sync_backend}.js`, `src/reducers/{org,history}.js`,
  `src/util/{file,settings}_persister.js`,
  `src/components/OrgFile/index.js` (dialog button)
- `src/sync_backend_clients/`: the clients, new `file_changed_error.js`
- `doc/webdav/webdav.conf`, the two nginx examples in `contrib`, and
  `e2e/helpers/webdav-mock-helper.js`

## Documentation

- `README.org`: new section "Sync conflicts" (`sync_conflicts`) after
  "Offline Support": when organice asks, what the buttons do, link to
  the WebDAV FAQ. "Data stored in your browser": add `syncedContents`,
  correct `lastSyncAt`.
- `WIKI.org`: under "Gotchas with WebDAV", how to allow `If-Match` and
  `If-None-Match` and which servers cannot do it; both headers in the
  examples there. Decision record `adr-005`, "Compare contents, write
  conditionally".
- `sample.org`: no change; what "Syncing" says stays true.
  `e2e/README.org`: the new options of the WebDAV mock.
- `changelog.org`, under today's date, `** Fixed`:
  - "Changes made elsewhere while organice syncs are no longer
    overwritten: organice asks", with the point "WebDAV servers on
    another domain need to allow the header =If-Match=."
  - "No more false sync conflicts when the clocks of server and device
    differ", with a link to #1125.

## Verification

- **Clients:** the request for update and create with and without a
  version; the refusal becomes `FileChangedError`; other errors stay as
  they are. WebDAV also: no, weak and unchanged ETag, header blocked by
  CORS, and offline, which must not switch the conditions off.
- **Store:** the fake back-ends of `archive.unit.test.js` and
  `undo.unit.test.js` get a version per write and refuse old ones.
  - A change elsewhere between download and upload: dialog, the server
    keeps the change. "Overwrite" after another change: asks again.
  - A push fails for organice, a newer one succeeds, the first arrives
    late: refused, the newer text stays. A push that arrived but seemed
    to fail: no dialog.
  - Server clock a minute ahead: no dialog. Change within 5 seconds:
    dialog.
  - Local copies without `syncedContents`, with and without changes.
  - The table of interleavings in the archive plan still holds.
- **Existing tests that encode the time comparison:** in
  `archive.unit.test.js` the `lastSyncAt` of `createStoreWith`, the
  tests with `modifiedAt` and the assertion at line 584; "keeps the sync
  time" in `undo.unit.test.js`; the push test in `org.unit.test.js`;
  `history.unit.test.js`; the records in `file_store.unit.test.js`; the
  time set a minute ahead in `undo-sync.spec.js`. The WebDAV client test
  expects `overwrite: true`.
- **e2e:** the WebDAV mock sends `Date.now()` as ETag, unquoted in
  PROPFIND, which the library drops. It needs a quoted ETag per write,
  412, a change right before the next PUT, and an option that aborts
  requests with the condition headers, as CORS would. New
  `conflict.spec.js`: the file changes right before the PUT, the dialog
  shows and the server keeps the other text; "Overwrite" replaces it.
  With the headers blocked, an edit is still saved.
- **By hand**, once per back-end: push a text with emoji and no final
  newline and sync again: "Nothing to sync". Comparing texts relies on
  the server returning what it was sent.

## Changes during the implementation

Where this differs from the parts above, this is what was built.

- **Browser cache (missing above).** The answers of a WebDAV server have
  no `Cache-Control`, so browsers may answer the GET from their cache for
  a while, whereas `stat` always asks the server. That gives an old text
  with the current ETag, and the upload would overwrite a change nobody
  has seen, with the condition fulfilled. Reproduced with Chromium and
  Apache. The WebDAV client now sends every request with
  `cache: 'no-store'`, through the library's `getPatcher()`; Forgejo's
  and GitLab's downloads do the same. WebKit adds `Cache-Control` and
  `Pragma` for it, but only after it has copied the headers for the CORS
  preflight (`CachedResourceLoader::requestResource`), so servers need
  not allow them.
- **`unconfirmedPushes` (new).** Step 2.3 only recognises a push that
  arrived without an answer if the user has not typed since. On a phone
  that is locked during the upload this is the normal case, and it would
  show a false conflict. organice keeps the last 5 texts that it sent
  without an answer, in the store and in the record. If the server has
  one of them, that is no conflict. A sync that succeeds clears them.
- **Undo history.** Past and future states drop `syncedContents` and
  `unconfirmedPushes`; otherwise the history would hold a copy of the
  file per push.
- **Second refusal in a row.** `doSync` syncs again silently only once.
  If that upload is refused too, it shows an error like for any failed
  push and then tries again, so a server that always refuses is noticed.
- **CORS check.** The request with the header runs between two without
  it, as the network can come back in between. It asks for the folder
  with `If-Match: *`, which any server accepts, so a 412 cannot be
  mistaken for a blocked header. Before the upload without a condition,
  the client compares the ETag once more. `If-None-Match` has the same
  fallback. If `stat` gets no answer when creating a file (some servers
  hide their 404 from the browser), the upload decides, as before.
- **Forgejo:** Gitea and older versions refuse an update with 422 and
  "sha does not match" instead of 409; both are recognised.
- **Actions.** `SET_SYNC_STATE` replaces `SET_LAST_SYNC_AT`, also for
  restoring a local copy.
- **Dialog.** It crashed without a time of the last sync; now it says
  "an unknown time".

Changed after a review of the pull request:

- **Files that did not change are not pulled.** "Existing users" above
  pulls every local copy without `syncedContents` once. That replaced all
  headers, and text that the user was typing was lost. For a copy without
  unsynced changes, the text of the last sync is the text of the copy, so
  it is used as `syncedContents` on startup. `doSync` also only marks a
  file as synced if its exported text is the one on the server.
- **`createFile` in the file browser** calls `markSynced` after all: the
  file browser loads the file while it is created. Without this, its first
  edit showed a false conflict.
- **CORS check.** One lost request was enough to switch the conditions
  off. Now both of two requests with the header must fail, with answered
  ones before, between and after them. Once the server has answered any
  request with the header, CORS allows it, and the check is skipped. What
  remains: before the first such answer, a connection that loses the
  upload and then exactly these two requests.
- **`unconfirmedPushes`** is written to the record when the push starts,
  not only with the next edit, as iOS can end organice during the push.

## Open questions

Decided on 2026-12-22: 1. yes; 2. one pull request; 3. no.


1. Is it fine to store the last synced text instead of the version? It
   costs a second copy of each file in memory and in IndexedDB, and the
   download before each push stays. Recommendation: yes; it is the only
   way that works on every WebDAV server.
2. One pull request or two? Recommendation: two, split after step 2. The
   first removes the clock comparison without touching the clients.
3. Should organice tell users in the app when their WebDAV server blocks
   the header? Recommendation: no, only in the console and the FAQ. They
   are no worse off than today.

## Sources

1. `CommitInfo`, `WriteMode`: <https://github.com/dropbox/dropbox-api-spec/blob/main/files.stone>
2. <https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1>
3. `node_modules/webdav/dist/node/operations/putFileContents.js`; Nextcloud: `checkPreconditions` in <https://github.com/sabre-io/dav/blob/master/lib/DAV/Server.php>
4. <https://docs.gitlab.com/api/commits/>; refusal: <https://gitlab.com/gitlab-org/gitlab/-/blob/master/app/services/files/multi_service.rb>
5. <https://codeberg.org/api/swagger>; refusal: <https://codeberg.org/forgejo/forgejo/src/branch/forgejo/routers/api/v1/repo/file.go>
6. MDN: <https://developer.mozilla.org/en-US/docs/Glossary/CORS-safelisted_request_header>, <https://developer.mozilla.org/en-US/docs/Glossary/CORS-safelisted_response_header>
7. <https://github.com/digital-blueprint/webapppassword/blob/main/lib/Connector/Sabre/CorsPlugin.php>
8. No `getetag` in <https://github.com/arut/nginx-dav-ext-module/blob/master/ngx_http_dav_ext_module.c>
9. `ap_make_etag_ex`: <https://github.com/apache/httpd/blob/trunk/server/util_etag.c>
10. `handlePut`: <https://github.com/golang/net/blob/master/webdav/webdav.go>
