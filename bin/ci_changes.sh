#!/usr/bin/env bash
#
# Classifies changed files for CI. Reads one path per line on stdin and
# prints which parts of CI they need:
#
#   app=true|false    tests and app deploy
#   docs=true|false   documentation build and deploy
#   site=true|false   build and deploy of the static pages in site/
#
# Files that match no rule count as app files, so a new kind of file is
# tested and deployed until someone classifies it here. Keep this list in
# sync with the "Continuous integration" section in CONTRIBUTING.org.

set -euo pipefail

app=false
docs=false
site=false

while IFS= read -r path || [ -n "$path" ]; do
    case $path in
        '')
            ;;
        README.org | WIKI.org | CONTRIBUTING.org | AI_POLICY.org | \
            CODE_OF_CONDUCT.md | \
            doc/setupfile | doc/org2html/* | \
            bin/compile_doc.sh | bin/compile_doc_and_upload.sh)
            docs=true
            ;;
        site/assets/js/open_app.js)
            # The e2e tests run this script in front of the app.
            app=true
            site=true
            ;;
        site/* | .htaccess | bin/test_htaccess.sh | \
            bin/make_link_preview.js | bin/resize_site_images.sh | \
            bin/compile_site.sh | bin/compile_site_and_upload.sh)
            site=true
            ;;
        ios/* | .github/workflows/testflight.yml | bin/ios_testflight.sh)
            ;;
        .github/workflows/ci.yml | bin/ci_changes.sh | bin/ci_install.sh | \
            bin/ci_select_jobs.sh | bin/ci_upload_marker.sh)
            app=true
            docs=true
            site=true
            ;;
        *)
            app=true
            ;;
    esac
done

printf 'app=%s\ndocs=%s\nsite=%s\n' "$app" "$docs" "$site"
