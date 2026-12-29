#!/usr/bin/env bash
#
# Builds the static pages and uploads them, followed by .htaccess, which puts
# the landing page in front of the app.

set -euo pipefail

# Sanity check that all variables are set to upload to FTP
for var in FTP_HOST FTP_USER FTP_PASSWD; do
    if [ -z "${!var:-}" ]; then
        echo >&2 "$var needs to be set for uploading to FTP."
        exit 1
    fi
done

cd "$(dirname "$0")/.."
bin/compile_site.sh
cd site/public

# fail-exit makes lftp, and with set -e this script, fail when the upload
# fails, so CI never records a deploy that did not happen. The images and
# styles go first, so that a page never refers to files that are missing, and
# .htaccess goes last, once the pages that it serves are there.
lftp "$FTP_HOST" <<END_SCRIPT
set cmd:fail-exit yes
user $FTP_USER $FTP_PASSWD
mirror -R -X *.html ./
mirror -R ./
put ../../.htaccess -o .htaccess
quit
END_SCRIPT
