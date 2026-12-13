#!/usr/bin/env bash

set -e

# Sanity check that all variables are set to upload to FTP
for var in FTP_HOST FTP_USER FTP_PASSWD; do
    if [ -z "${!var:-}" ]; then
        echo >&2 "$var needs to be set for uploading to FTP."
        exit 1
    fi
done

# Configure available back-end API keys
cp .env.sample .env
[ -z ${REACT_APP_DROPBOX_CLIENT_ID+x} ] || sed -i "s/your_dropbox_client_id/${REACT_APP_DROPBOX_CLIENT_ID}/" .env

[ -z ${REACT_APP_GITLAB_CLIENT_ID+x} ] || sed -i "s/your_gitlab_client_id/${REACT_APP_GITLAB_CLIENT_ID}/" .env
[ -z ${REACT_APP_GITLAB_SECRET+x} ] || sed -i "s/your_gitlab_secret/${REACT_APP_GITLAB_SECRET}/" .env

yarn install
yarn run build
cd dist
# fail-exit makes lftp, and with set -e this script, fail when the upload
# fails, so CI never records a deploy that did not happen.
lftp "$FTP_HOST" <<END_SCRIPT
set cmd:fail-exit yes
user $FTP_USER $FTP_PASSWD
mirror -R ./
quit
END_SCRIPT
