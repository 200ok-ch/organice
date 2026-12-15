# Tutorial-first documentation

## Context

Archiving (pull request #1164) is documented mostly in `README.org`. In
the tutorial `sample.org` it is one long clause in item 11 of "All icons
in the header action bar": the refile icon, the long-press, undo, the
limit to the last archive action and the in-memory archive file, all in
one list item, tried out on the header "Tap on any header to open it",
which the rest of the tutorial needs.

`AGENTS.md` did ask for the feature in `sample.org`, and it is there,
with an e2e test. The rule was followed at its minimum, for three
reasons:

1. The rule does not say what "documented in the tutorial" looks like.
   "Add the feature where related features are shown" is met by a clause
   in the list of icons.
2. Nothing says that the tutorial leads and `README.org` is the
   reference, so the detail went to `README.org`.
3. The plan of the feature set the minimum ("`sample.org` explains the
   long-press next to refile"), and nothing requires a plan to say what
   the tutorial gets.

`README.org` also says which Org options archiving does not support
(`#+ARCHIVE:`, the `ARCHIVE` property). "Current
restrictions/expectations of organice" in `README.org` already says that organice understands only a few in-buffer
settings and keeps the others unused.

## Decisions

Agreed with the user:

- Archiving gets its own section in `sample.org`, with example headers
  made for it.
- `README.org` keeps a short description of each feature (the published
  documentation is built from it) and holds the reference material that
  the tutorial cannot show.
- The documentation says what organice does, not which Org options it
  leaves out.
- `AGENTS.md` is changed so that this does not happen again, on the
  archive branch, not as a pull request of its own.

## Approach

### 1. `AGENTS.md`, section "Documenting a new feature"

Rewrite the section; keep its other content (the four places, the "also,
where it applies" list, the rule for bug fixes, no hard wraps) and the
anchors other files link to. New or sharper rules:

1. **The tutorial leads.** `sample.org` is where users learn a feature.
   `README.org` describes each feature briefly and is the reference for
   what the tutorial cannot show: setup, sync back-ends, limits, what
   happens when something fails. A feature that is only in `README.org`
   counts as undocumented.
2. **The form in the tutorial.**
   - A feature of its own gets its own header in `sample.org`, next to
     related features, with example content made for it and a sentence
     that tells the user what to do. The examples are there to be used
     up: the user must not need a header that the rest of the tutorial
     relies on.
   - A variation of an existing feature extends the section of that
     feature.
   - An entry in a list of icons or shortcuts names the action in a few
     words and points to the section. It is never the documentation
     itself.
3. **The e2e test uses the tutorial's example.** The test for a feature
   acts on the example content of its section in `sample.org`, so the
   section cannot shrink or lose its examples without a failing test.
4. **The plan says what the documentation gets.** The plan of a feature
   that users can see has a part "Documentation": the section in
   `sample.org` with its example content, the section in `README.org`,
   and the changelog entry. It is written, and reviewed, before the
   code.
5. **Say what organice does.** Don't list the Org options, variables or
   settings that a feature leaves out. "Current
   restrictions/expectations of organice" in `README.org` covers that in general; add to it only when users are
   likely to lose data or be misled otherwise.

Keep the section short: agents read it on every task. Say each rule
once.

`AGENTS.md` is read by every agent in this repository; check that
`CONTRIBUTING.org` does not say something different about documentation
(its definition of done), and align it if it does.

### 2. `sample.org`

- New section `** Archiving` under `* Actions`, after `** Moving
  headers` and its example subtree (archiving moves a header, to
  another file), before `** Syncing`.
- Content, in the voice of the neighbouring sections, no hard wraps:
  - What it is, in one or two sentences: a long-press on the refile icon
    moves the header and its subheaders to the archive file, for
    `todo.org` that is `todo.org_archive`, like
    `org-archive-subtree-default` in Emacs; link to the Org manual as
    item 11 does now.
  - "Try it on these": example headers made for archiving, for example
    a finished project with two or three subheaders and a `DONE` item
    of its own. Choose content that reads like something one archives.
  - Undo: one sentence that points to "Undo / Redo"; in the sample,
    without signing in, the undo shortcut (`Ctrl+/` with a header
    selected) is the only way, so say that here.
  - In your own files: it needs a connection, and the archive file is a
    file next to the one you archive from; here in the sample it only
    exists in memory.
  - Not here: the `ARCHIVE_*` properties, the order of the uploads,
    conflicts, the limit of the undo history. Those are reference
    (`README.org`); one closing pointer to "Archiving" in the
    documentation is enough if the neighbouring sections link out in a
    similar way, otherwise none.
- Item 11 of "All icons in the header action bar" goes back to the
  refile link plus a few words: long-pressing archives, see "Archiving"
  below. Compare with item 6 (plus, long-press duplicates).
- "Undo / Redo" stays as it is unless it says something that archiving
  makes wrong.
- Check the whole file for other places that mention the header
  "Tap on any header to open it" being archived, or that rely on the
  old text.

### 3. `README.org`, section "Archiving"

- Starts with the short description (what, how, where the header goes),
  then the reference: the `ARCHIVE_*` properties, that it needs a
  connection and what "Not archived" means, the order of saving and the
  worst case, undo and redo with their limits. Keep the `CUSTOM_ID`
  `archiving`.
- Remove the sentence about `#+ARCHIVE:` and the `ARCHIVE` property.
  The remark about the sample's in-memory archive file moves to
  `sample.org` (it is already there) and leaves `README.org`, together
  with the sentence about the undo shortcut in the sample.
- The section is long. Tighten it where it says the same thing twice,
  without dropping a fact a user needs when something goes wrong. Do
  not rewrite it for style.

### 4. Tests

- `e2e/tests/org-file/header-actions.spec.js`: the archive tests on the
  sample (mouse long-press, the finger tests that archive or must not
  archive, undo) act on the new example headers instead of "Tap on any header to open it" and
  "Tables". The tests for the short tap and for duplicating stay as
  they are. Check the `sample` fixture and helpers in `e2e/` for
  anything that counts or addresses headers by position and would shift
  with the new section (`e2e/README.org` describes them).
- `src/components/OrgFile/OrgFile.integration.test.js` and its snapshot
  render `sample.org`? If they do, update the snapshot for the new
  section and nothing else; say in the report what changed in it. (One
  test in that file, "TaskList › orders tasks for an Org file", fails
  on `master` already.)
- Any unit test that parses `sample.org` and counts headers.

### 5. Changelog and plan

- `changelog.org`: the archive entry stays; if it mentions the
  unsupported options, remove that. No new entry: this is documentation
  of a feature that is not released yet.
- `plans/2026-12-14-archive-subtree.md`: its "Tutorial and
  documentation" part points to this plan.

## Files to change

`AGENTS.md`, `sample.org`, `README.org`,
`e2e/tests/org-file/header-actions.spec.js`, snapshots that include the
sample, `plans/2026-12-14-archive-subtree.md`; `CONTRIBUTING.org` only
if it contradicts the new rules.

## Changes during implementation

- `README.org` has no section "Org mode compatibility"; the section
  that says organice understands only a few in-buffer settings is
  "Current restrictions/expectations of organice" (in "Usage"). The
  rule in `AGENTS.md` and the context above name that section.
- The finger tests "does not archive when the finger moves away" and
  "… scrolls the page" press the refile icon too; they act on the
  example headers as well, so that all tests of archiving use the
  tutorial's example.
- `CONTRIBUTING.org` stays as it is: its definition of done says only
  "Code has been documented", which does not contradict the new rules.

## Review of the implementation

No blocking problems; the section works at desktop and phone size.
Changes after the review:

- `AGENTS.md`: a variation of a feature also needs an example of its
  own, and the "used up" rule applies to every case; a rule for
  features the sample cannot show (section with a few sentences, e2e
  test in `e2e/tests/authenticated/` when the WebDAV mock can show
  it); the e2e test does what the section tells the user and checks
  what it says happens; every feature that users can see has a plan
  with a part "Documentation", committed before the code (the line
  about `plans/` under "Where things are documented" says so too);
  options that organice leaves out are mentioned only when users would
  lose data or be misled, in one sentence in the feature's section in
  `README.org`. This replaces the reference to "Current
  restrictions/expectations of organice", which covers only in-buffer
  settings and content before the first headline.
- `sample.org`: undo in the sample. Checked in the app: signed in, the
  sample at `/sample` has undo and redo buttons, which undo and redo
  archiving; the sample that the help button opens has none (the
  header bar shows "Done"), and `Ctrl+/` undoes there. The tutorial
  says when the button appears, and how to get the examples back on a
  phone (reload, or reopen it from the help button, which parses the
  sample again).
- `README.org`: says that the subtree always moves to
  `<file>_archive`, so that users of `org-archive-location` are not
  misled; a header changed during the upload stays an unsaved change of
  the archive file until the next sync (the code does not save it
  again at once).
- e2e: the undo test undoes both archive actions and checks that the
  subheaders come back.

## Verification

- Read the new section in the running app (`/sample`): it renders as
  intended, the examples can be archived one after the other, undo
  brings the last one back.
- `CI=true yarn test`, `yarn lint`, `npx prettier --check` on changed JS
  files.
- `e2e/tests/org-file/header-actions.spec.js` with `--repeat-each=3`,
  then `yarn test:e2e` once (see "Running tests" in `AGENTS.md`; delete
  `dist/` and `.parcel-cache` first).
- `bin/compile_doc.sh` still builds the documentation, if it can run
  locally; otherwise the `docs` job in CI.
- Review: does the new `AGENTS.md` text, read by someone who does not
  know this history, lead to a tutorial section of its own for the next
  feature? Is each rule stated once and checkable?
