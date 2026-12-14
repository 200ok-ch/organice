#!/usr/bin/env bash

set -e

# Sanity check that all variables are set to upload to FTP
for var in FTP_HOST FTP_USER FTP_PASSWD; do
    if [ -z "${!var:-}" ]; then
        echo >&2 "$var needs to be set for uploading to FTP."
        exit 1
    fi
done

here=$(dirname "$0")

if ! "$here/compile_doc.sh"; then
    echo >&2 "compile_doc.sh failed; skipping upload"
    exit 1
fi

# fail-exit makes lftp, and with set -e this script, fail when the upload
# fails, so CI never records a deploy that did not happen.
lftp "$FTP_HOST" <<END_SCRIPT
set cmd:fail-exit yes
user $FTP_USER $FTP_PASSWD
put documentation.html
quit
END_SCRIPT
