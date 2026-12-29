#!/usr/bin/env bash
#
# Decides which CI jobs a run needs and prints them as
#
#   app=true|false    tests and app deploy
#   docs=true|false   documentation build and deploy
#   site=true|false   build and deploy of the static pages in site/
#
# on stdout, ready for $GITHUB_OUTPUT. Explanations go to stderr and to
# $GITHUB_STEP_SUMMARY.
#
# - pull_request: the files the pull request changes (the checkout is the
#   merge commit, so HEAD^1 is the base branch).
# - push to master: the files changed since the commit that is deployed,
#   as recorded in the marker files deployed-app.sha, deployed-docs.sha
#   and deployed-site.sha on the production host. Diffing against the
#   deployed commit instead of the previous push means a run that was cancelled or failed never loses
#   a deploy: the next run deploys its changes, too.
# - anything else: everything.
#
# Every error answers "true": an unreadable or invalid marker, a failing
# git command or a failing classifier never skips a job.
#
# Runs locally from any checkout, for example:
#
#   GITHUB_EVENT_NAME=push GITHUB_REF=refs/heads/master bin/ci_select_jobs.sh
#
# MARKER_BASE_URL overrides where the markers are read from.

set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
event=${GITHUB_EVENT_NAME:-}
ref=${GITHUB_REF:-}
marker_base_url=${MARKER_BASE_URL:-https://organice.200ok.ch}
# Query string to bypass caches between the host and the runner.
run_id=${GITHUB_RUN_ID:-local-$$}
summary=${GITHUB_STEP_SUMMARY:-/dev/null}

log() {
    printf '%s\n' "$*" >&2
    printf '%s\n' "$*" >>"$summary"
}

# Prints the commit recorded in marker file $1 if it can serve as the base
# of a diff: 40 hex characters naming a commit that is an ancestor of HEAD.
deployed_commit() {
    local name=$1 url sha
    url="$marker_base_url/$name?run=$run_id"
    if ! sha=$(curl -fsS --max-time 30 --max-filesize 1000000 "$url"); then
        log "$name: cannot be read from $url"
        return 1
    fi
    if ! [[ $sha =~ ^[0-9a-f]{40}$ ]]; then
        log "$name: does not contain a commit hash (missing marker?)"
        return 1
    fi
    if ! git cat-file -e "$sha^{commit}" 2>/dev/null; then
        log "$name: $sha is not a commit in this repository"
        return 1
    fi
    if ! git merge-base --is-ancestor "$sha" HEAD; then
        log "$name: $sha is not an ancestor of HEAD (rewritten history?)"
        return 1
    fi
    log "$name: $sha"
    printf '%s\n' "$sha"
}

# Prints true or false: whether the files changed between commit $2 and HEAD
# need the part $1 (app, docs or site).
needed() {
    local part=$1 base=$2 files classes value
    # --no-renames lists a moved file under its old and its new path, so
    # moving a file out of src/ still counts as an app change.
    if ! files=$(git -c core.quotePath=false diff --no-renames --name-only "$base" HEAD); then
        log "$part: git diff $base HEAD failed"
        echo true
        return
    fi
    log "$part: files changed since $base:"
    log "${files:-  (none)}"
    if ! classes=$(printf '%s\n' "$files" | "$here/ci_changes.sh"); then
        log "$part: classifying the files failed"
        echo true
        return
    fi
    value=$(printf '%s\n' "$classes" | sed -n "s/^$part=//p")
    if [ "$value" = false ]; then
        echo false
    else
        echo true
    fi
}

printf '### Changes\n\n```text\n' >>"$summary"
log "Event: ${event:-(none)}, ref: ${ref:-(none)}, HEAD: $(git rev-parse HEAD 2>/dev/null || echo '(unknown)')"

app=true
docs=true
site=true

if [ "$event" = pull_request ]; then
    if base=$(git rev-parse --verify -q 'HEAD^1'); then
        app=$(needed app "$base")
        docs=$(needed docs "$base")
        site=$(needed site "$base")
    else
        log "HEAD has no parent: running everything"
    fi
elif [ "$event" = push ] && [ "$ref" = refs/heads/master ]; then
    if base=$(deployed_commit deployed-app.sha); then
        app=$(needed app "$base")
    fi
    if base=$(deployed_commit deployed-docs.sha); then
        docs=$(needed docs "$base")
    fi
    if base=$(deployed_commit deployed-site.sha); then
        site=$(needed site "$base")
    fi
else
    log "Neither a pull request nor a push to master: running everything"
fi

# Anything but an exact "false" means "run".
[ "$app" = false ] || app=true
[ "$docs" = false ] || docs=true
[ "$site" = false ] || site=true

log "Result: app=$app docs=$docs site=$site"
printf '```\n' >>"$summary"

printf 'app=%s\ndocs=%s\nsite=%s\n' "$app" "$docs" "$site"
