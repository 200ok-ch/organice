#!/usr/bin/env bash
#
# Builds the static pages (landing page, privacy policy) from site/ into
# site/public/. Needs Hugo, the extended edition, for WebP images.

set -euo pipefail

cd "$(dirname "$0")/.."

rm -rf site/public
hugo --source site --minify --panicOnWarning

# The pages are uploaded next to the app, which owns /index.html: installed
# apps and the service worker load it. .htaccess serves home.html for /.
mv site/public/index.html site/public/home.html

# Nothing here may replace a file of the app.
for file in index.html service-worker.js manifest.json manifest.webmanifest favicon.ico documentation.html; do
    if [ -e "site/public/$file" ]; then
        echo >&2 "Error: the site must not contain $file, it would replace the app's file."
        exit 1
    fi
done

find site/public -type f
