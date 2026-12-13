# Make full use of the ReadTheOrg theme in the documentation build

## Context

`bin/compile_doc.sh` concatenates `README.org`, `WIKI.org`, `CONTRIBUTING.org`
and `CODE_OF_CONDUCT.md` into `documentation.org` and exports it with Emacs
(`doc/org2html/init.el`) using the ReadTheOrg theme from `doc/setupfile`
(pinned to org-html-themes commit `fce5ef6` in 49af7162). The result is
deployed to https://organice.200ok.ch/documentation.html by CI on every push
to `master`.

An inspection of the live page and the pinned theme sources found:

1. No syntax highlighting: 27 source blocks, zero highlighted tokens. The
   theme's `htmlize.css` styles `org-*` classes, but the export does not emit
   them.
2. 107 headings have no `CUSTOM_ID` and get random ids (`#org18dd005`) that
   change on every build, so shared deep links break on the next deploy.
3. The theme's admonition boxes (`#+begin_note`, `#+begin_warning`,
   `#+begin_tip`, ...) are unused, although the docs contain "Note:" /
   "Please note:" paragraphs.
4. Page chrome: a "Validate" link in the postamble, XHTML 1.0 Strict doctype,
   a doubled title ("organice documentation" followed by the README's own
   centred `<h1>`), and a 114-entry sidebar.
5. `doc/setupfile` loads `jquery.stickytableheaders`, which the pinned
   `readtheorg.js` never calls, and pulls jQuery and Bootstrap from two extra
   CDNs although the pinned theme commit vendors both (jQuery 2.1.3, the
   version upstream's own setup file uses, and Bootstrap 3.3.4).
6. `bin/compile_doc.sh` uses `sed -i` without a suffix, which fails on macOS.

## Approach

### 1. Syntax highlighting (`doc/org2html/init.el`)

Set `org-html-htmlize-output-type` to `'css` so htmlize emits `org-*` classes.

### 2. Stable anchors (`doc/org2html/init.el`)

Add a function to the pre-parsing export hook
(`org-export-before-parsing-functions`, falling back to
`org-export-before-parsing-hook` on Org < 9.6) that gives every heading
without a `CUSTOM_ID` one derived from its title: lowercase, non-alphanumerics
collapsed to `-`. Existing `CUSTOM_ID`s are never changed and are reserved
first. On a collision, prefix the parent's id; if still colliding, append a
numeric suffix. The source `.org` files stay untouched; only the export
buffer is modified.

### 3. Admonitions (`README.org`, `WIKI.org`)

Convert the note paragraphs (`README.org` "Please note:" / "Note:" in the
Deployment section, the ADR note in `WIKI.org`) to `#+begin_note` blocks, and
other clear warnings/tips if any are found on a read-through.

`README.org` is also rendered by GitHub. Before touching it, render a sample
with `org-ruby` (the renderer GitHub uses) in a temp directory. If the block
markers leak into the output or the content disappears, leave `README.org`
alone and convert only inside `WIKI.org`.

### 4. Page chrome

- `org-html-validation-link nil` in `init.el`.
- `org-html-doctype "html5"` in `init.el`. Leave `org-html-html5-fancy` off
  unless a browser check shows the theme's sidebar, search and mobile toggle
  still work with the `<main>`/`<nav>` elements it produces.
- Drop the README's centred `#+html: <h1 ...>organice - ...</h1>` line from
  the docs build only (filter in `compile_doc.sh`); GitHub keeps it.
- `#+OPTIONS: toc:2` in `doc/setupfile` to shorten the sidebar; theme search
  still covers deeper sections.

### 5. Script tags (`doc/setupfile`)

- Remove `jquery.stickytableheaders`.
- Load jQuery and Bootstrap from the vendored copies at the pinned commit on
  jsDelivr, so all assets come from one pinned origin.

Non-goal: self-hosting the theme next to `documentation.html`. It would
require changing the FTP upload from one file to a directory; revisit only if
the CDN becomes a problem.

### 6. Portability (`bin/compile_doc.sh`)

Fold the `REPO_PLACEHOLDER` substitution into the existing `sed` pipeline
instead of `sed -i`, so `make docs` works on macOS and Linux.

### Docs

Update the "Building this documentation" section in `WIKI.org` if the build
behaviour described there changes (generated anchors, admonition blocks).

## Files to change

- `doc/org2html/init.el`
- `doc/setupfile`
- `bin/compile_doc.sh`
- `README.org`, `WIKI.org` (admonitions, build section)

## Verification

- `./bin/compile_doc.sh` succeeds locally (macOS) and in the CI `docs` job
  (Ubuntu Emacs).
- In `documentation.html`: `<span class="org-...">` tokens present; no
  `id="org[0-9a-f]{7}"` ids; two consecutive builds give identical ids; every
  existing `CUSTOM_ID` anchor and every `#anchor` link in the page still
  resolves; no duplicate ids; no "Validate" link; `<!DOCTYPE html>`; one
  title.
- Browser check with Playwright at desktop and mobile width: no console
  errors or 404s, sidebar scrollspy, search, copy buttons, admonition boxes
  and the mobile "Table of Contents" toggle work.
- `README.org` rendering on GitHub is unchanged or better (org-ruby check).

## Outcome and deviations (implementation)

- Admonitions (revised after review): `#+begin_note` blocks are dropped
  with their content by org-ruby 0.10.1, and GitHub renders `WIKI.org`
  too. Notes are therefore written as a paragraph between
  `#+html: <div class="note">` and `#+html: </div>` lines. org-ruby keeps
  the content (and the div); Org exports the div, and the theme turns it
  into a titled Note box. Applied to the two `README.org` Deployment notes
  and the two `WIKI.org` notes (CORS, ADR-001 status).
- Anchor scheme (revised after review): order-independent. A slug used
  by exactly one heading (and not an existing CUSTOM_ID) is used as is;
  every heading whose slug repeats or equals an existing CUSTOM_ID gets
  its parent's id as prefix; a numeric suffix only as last resort. The
  WIKI.org top-level Development heading got `CUSTOM_ID:
  development-architecture`.
- `compile_doc.sh` rewrites absolute `documentation.html#` links in all
  concatenated files, deletes `documentation.html` before the export, and
  no longer has the `Documentation:` line filter, which matched nothing.
- Org's `text-<section-number>` wrapper ids of the previously unnamed
  headings (84 on the live page) are now `text-<slug>`; they are
  positional, nothing links to them, and they are not preserved.
- Generated ids: headings no longer get random ids, but Org also gives
  every example block, special block and figure an `orgXXXXXXX` id. Those
  are not link targets; instead of removing them, `init.el` seeds
  `random` before parsing so they are identical across builds. The
  verification item "no `id="org[0-9a-f]{7}"` ids" therefore holds for
  headings only.
- Font Awesome: the browser check found two 404s. `readtheorg.css` loads
  Font Awesome 4.1.0 (admonition icons) from `../fonts/`, which the pinned
  theme commit does not contain. `doc/setupfile` redefines the font face
  with the same version from jsDelivr (`npm/font-awesome@4.1.0`).
