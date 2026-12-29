# Static landing page with Hugo

## Context

The landing page is a React component, so https://organice.200ok.ch/ serves an
empty HTML shell to anything that does not run JavaScript. `/robots.txt` and
`/sitemap.xml` return the same shell, as does every unknown address. The iOS
app shows the same marketing page to signed-out users, which is a likely
reason for a rejection on the App Store ("repackaged website").

Goal: a static landing page that search engines can index, and a small
welcome screen inside the app. Existing users must not notice the change.

## Decisions

Agreed with munen on 2026-12-29:

- Everything stays on `organice.200ok.ch`. Moving the app to `/app` or a
  subdomain would lose sign-ins and local settings (stored per origin) or
  break links and home-screen installs.
- Apache serves the static page only for `/` without a query string:

  | Request | Served |
  |---|---|
  | `/` | static page |
  | `/?code=...` (Dropbox, GitLab), `/?captureFile=...` (bookmarklets, Siri) | app |
  | `/index.html` (start URL of the installed app) | app |
  | `/file/...`, `/files`, `/sample`, `/sign_in`, any other address | app |

- A script in the head of the static page sends signed-in users to
  `/index.html` before the page is drawn. It looks at
  `authenticatedSyncService` in localStorage. The app never loads `/` again
  by itself when signed out, so there is no redirect loop.
- Offline, signed-in users get the cached app at `/`, as today. Signed-out
  users may see the landing page from the browser's cache for a while.
- Signed-out users see a welcome screen inside the app, on the web and on
  iOS. Self-hosted instances have no static page and show it at `/`.
- The privacy policy becomes a static page, rewritten to say what organice
  does. App and store listing link to it.

## Approach

### App

- New component `Welcome` (sign in, tutorial, privacy policy) replaces
  `Landing`. Remove `isLandingPage`, the Bootstrap template, its fonts and
  the packages only the landing page used.
- `PrivacyPolicy` goes; the welcome screen and the settings link to
  https://organice.200ok.ch/privacy-policy.html.
- WebDAV and Forgejo sign-ins load `/index.html` instead of `/`.
- `base.css` keeps the selector `.App:not(.landing-page)`: removing the
  `:not()` would lower its specificity and change which rules win.

### Site (`site/`)

- Hugo, no JavaScript framework, no analytics and nothing loaded from other
  hosts. Design: see below.
- `bin/compile_site.sh` builds to `site/public/` and renames `index.html` to
  `home.html`. The app owns `/index.html` in the same directory on the
  server; the script fails if the site would still contain that file.
- `robots.txt` and `sitemap.xml` (landing page, privacy policy,
  documentation).

### Design

The first version had a design of its own, which munen rejected. The design of
the old landing page (SB UI Kit Pro) is a paid template that must not be in a
public repository. Agreed with munen on 2026-12-29:

- Audience: people who want a todo and notes app and will install the iOS
  app later, not only Org mode users. Org mode gets a short section further
  down.
- Template: [Small Apps](https://github.com/themefisher/small-apps-bootstrap)
  by Themefisher, MIT, commit `f2ef917`. Keep its layout and components.
  Change only the colours (from the logo and the app) and the grey of the
  text (contrast).
- `site/assets/small-apps/` has the copied files and their licences: its
  SCSS, Bootstrap 4.5.3 (MIT) and Themify Icons. Open Sans and Lora (OFL)
  come from our server instead of Google.
- Not copied: the demo pictures (not covered by the MIT licence) and the
  plugins (jQuery, slick, AOS, fancyBox, which is GPL or paid, maps). A few
  lines of JavaScript open the menu on phones.
- The two phones at the top are fanned out: the agenda leans to the right, so
  that its title and entries are not hidden behind the lists and new users
  see what it is.
- Pictures are lossless WebP in exactly the sizes shown, for 1x, 2x and 3x
  (`bin/resize_site_images.sh`): lossy compression blurs thin coloured text.
- Pictures: new screenshots of organice with a Getting Things Done setup
  (inbox, next, projects, waiting, contexts), and the profile pictures of the
  quoted users, served from our server.
- One section says where organice runs, by device and without the word PWA:
  iOS app (beta), Android home screen, browser on computers.
  Its picture is one centred group of computer, tablet and phone. Check the
  page at 390, 768, 1024, 1280 and 2000 pixels.
- The phone pictures look like the app on an iPhone 18 Pro: status bar in the
  colour of the header bar, Dynamic Island, its proportions and corners, and
  fonts like Courier and Verdana, which Linux does not have.
- The text names no method: organice is not tied to Getting Things Done, the
  screenshots only show one way to set it up.
- The main buttons are the live demo and signing in. The App Store button
  follows when the app is released.

### Apache (`.htaccess`)

- Rule for `/`, active only while `home.html` exists; permanent redirect from
  `/privacy-policy` to `/privacy-policy.html`.
- `X-Robots-Tag: noindex` on the app's `index.html`. Not a meta tag: until
  the rule is live, `/` is the app, and a meta tag would remove
  the site from search results.
- CI uploads `.htaccess` after the pages. So far it was uploaded by hand, and
  the copy in production was older than the one in the repository.

### CI

- New part `site` in `bin/ci_changes.sh` and `bin/ci_select_jobs.sh`, job
  `site` (build, test of the Apache rules), job `deploy-prod-site` with
  marker `deployed-site.sha`, and an extra step in `deploy-stage`.

### Link preview and search engines

- `og:image` is a picture made for it (1200x630, `link-preview.jpg`): logo,
  headline and the two phones. The screenshot used so far doesn't say what
  organice is. `bin/make_link_preview.js` takes it from the built page.
- `og:image:width`, `height` and `alt`, and `twitter:card` for a large picture.
- Structured data (schema.org, JSON-LD) on the landing page: the website is
  called organice, and organice is a web application by 200ok GmbH under the
  AGPL. No ratings, because we have none.

## Verification

- `bin/test_htaccess.sh`: starts Apache in Docker with `.htaccess` and checks
  every address of the table above, with and without `home.html`.
- e2e: the redirect script with the app behind it: signed in, signed out,
  signed out after a sign-in, sign-in started but cancelled.
- Unit test for `Welcome`; existing e2e tests adapted.
- By hand on staging: Dropbox and GitLab sign-in, a home-screen install on
  an iPhone from before the change, offline start.

## Go-live

1. Test on staging.
2. Merge. CI deploys the app, the site and `.htaccess`; from then on `/` is
   the static page. Deleting `home.html` on the server undoes it.
3. Redirect https://200ok.ch/organice.html (a second landing page with the
   same text, repository `200ok.ch`) to https://organice.200ok.ch/.

## Documentation

- `sample.org`: nothing. The tutorial does not mention the landing page, and
  the welcome screen links to the tutorial.
- `README.org`: "Development" describes the site; "Routing" describes the
  optional landing page for self-hosted instances.
- `WIKI.org`: new decision record, adr-002 is superseded.
- `CONTRIBUTING.org`: the CI part `site`.
- `changelog.org`: "Changed", new landing page and welcome screen.
