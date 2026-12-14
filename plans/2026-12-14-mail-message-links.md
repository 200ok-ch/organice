# Open links to emails in the mail app

## Context

Emacs mail clients store Org links that point to one email by its
Message-ID, for example
`[[mu4e:msgid:GV0P278...@GV0P278MB0356.CHEP278.PROD.OUTLOOK.COM][AW: KI Horoskope]]`.
organice renders them as `<a href="mu4e:msgid:...">`. No app outside Emacs
handles these schemes, so tapping such a link does nothing.

Apple Mail on iOS and macOS registers the `message:` scheme, which opens a
mail by Message-ID: `message://%3Cid@host%3E`.

Decision (munen, 2026-12-14): support all link formats that carry a
Message-ID, and rewrite them on Apple platforms only (iPhone, iPad, Mac).
On every other platform the links stay exactly as written. An earlier draft
rewrote them to the standard `mid:` scheme (RFC 2392) there; that was
dropped.

## Approach

A pure function in `src/lib/mail_links.js` extracts the Message-ID from a
link and builds the `message:` link. `AttributedString` uses it in
`renderLink` when `isApplePlatform()` is true; other links, and all links on
other platforms, are rendered as before.

Recognised link formats (the Message-ID is what all of them share):

| Link                                   | Written by                     |
|----------------------------------------|--------------------------------|
| `mu4e:msgid:ID`                        | mu4e                           |
| `notmuch:id:ID`                        | notmuch (ol-notmuch)           |
| `gnus:GROUP#ID`                        | Gnus (ol-gnus)                 |
| `wl:FOLDER#ID`                         | Wanderlust                     |
| `mhe:FOLDER#ID`                        | MH-E                           |
| `rmail:FOLDER#ID`                      | Rmail                          |
| `mew:FOLDER#ID`                        | Mew                            |
| `vm:FOLDER#ID`, `vm-imap:ACCOUNT:FOLDER#ID` | VM                        |
| `message://%3CID%3E`, `message://ID`   | Apple Mail, org-mac-link       |
| `mid:ID`                               | RFC 2392, Thunderbird          |
| `thunderlink://messageid=ID`           | ThunderLink                    |

Rules:

- Angle brackets and quotes around the ID are removed; percent-encoding is
  decoded.
- The formats were checked against the sources (2026-12-14): `ol-gnus.el`,
  `ol-mhe.el`, `ol-rmail.el` (Org 9.8), `ol-wl.el`, `ol-vm.el`,
  `ol-mew.el` (org-contrib), `ol-notmuch.el`, `mu4e-org.el` (mu 1.14),
  `org-mac-link.el` and the ThunderLink README. All of them store the ID
  without angle brackets and do not escape it. org-mac-link writes
  `message://ID`, not `message:ID`. Wanderlust and Mew folders may start
  with `%#` (imap-uw MH); the ID follows the `#` after the folder.
- Links without a Message-ID stay untouched: queries (`mu4e:query:...`,
  `notmuch:thread:...`, `notmuch-search:...`), a folder alone (`gnus:GROUP`)
  and Gnus article numbers (`gnus:GROUP#1234`).
- Apple platform means Bowser's OS name is iOS or macOS. iPadOS reports
  itself as macOS, so it is covered. Target: `message://%3CID%3E`.
- The rewritten link is a plain `<a href>` without `target="_blank"`, like the
  existing `mailto:` and `tel:` links, so that no empty tab opens.

Limits, to be documented: `message:` opens Apple Mail only, and Mail finds
only mails it has synced on that device.

## Files to change

- `src/lib/mail_links.js`, `src/lib/mail_links.unit.test.js` (new)
- `src/lib/browser_utils.js`: `isApplePlatform`
- `src/components/OrgFile/components/AttributedString/index.js`
- `sample.org`: header "Links to emails"
- `e2e/tests/org-file/mail-links.spec.js` (new)
- `README.org`: "Links to emails" under "Usage" (`CUSTOM_ID: mail_links`)
- `changelog.org`

## Verification

- `yarn test`, `yarn lint`
- `yarn test:e2e` for the new spec in all projects (desktop and mobile,
  Apple and other user agents) and the full suite in Chromium, because
  `sample.org` gets a new header.
- On a real iPhone (munen): tap a link to a mail that is in Mail, in the
  iOS app and in Safari.
