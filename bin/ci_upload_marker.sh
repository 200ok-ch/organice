#!/usr/bin/env bash
#
# Records on the FTP host which commit is deployed: uploads a file named $1
# (deployed-app.sha, deployed-docs.sha or deployed-site.sha) that contains $GITHUB_SHA.
# bin/ci_select_jobs.sh reads these markers to decide what the next run on
# master has to deploy. Run this only after the deploy succeeded.

set -euo pipefail

name=${1:?Usage: $0 deployed-app.sha|deployed-docs.sha|deployed-site.sha}

for var in FTP_HOST FTP_USER FTP_PASSWD GITHUB_SHA; do
    if [ -z "${!var:-}" ]; then
        echo >&2 "$var needs to be set for uploading the deploy marker."
        exit 1
    fi
done

if ! [[ $GITHUB_SHA =~ ^[0-9a-f]{40}$ ]]; then
    echo >&2 "GITHUB_SHA is not a commit hash."
    exit 1
fi

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
printf '%s\n' "$GITHUB_SHA" >"$dir/$name"
cd "$dir"

lftp "$FTP_HOST" <<END_SCRIPT
set cmd:fail-exit yes
user $FTP_USER $FTP_PASSWD
put $name
quit
END_SCRIPT

echo "Recorded $GITHUB_SHA in $name"
