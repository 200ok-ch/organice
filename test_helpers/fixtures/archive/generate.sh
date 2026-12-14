#!/usr/bin/env bash
# Generates the expected results of the archive tests in
# src/reducers/org.unit.test.js with Emacs `org-archive-subtree-default`
# (`emacs -Q`, so with the default settings). Run it again when the
# source fixtures change.
#
# The archive time is replaced with 2026-12-14 Mon 10:00 and the path of
# the source file with /todo.org, the values the tests use.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

cat >"$work/archive.el" <<'EOF'
(require 'org)
(require 'org-archive)
;; The default since Org 9.5, set for older versions.
(setq org-adapt-indentation nil)
(let ((file (car command-line-args-left))
      (regexps (cdr command-line-args-left)))
  (setq command-line-args-left nil)
  (find-file file)
  (dolist (regexp regexps)
    (goto-char (point-min))
    (re-search-forward regexp)
    (org-archive-subtree-default))
  (save-some-buffers t))
EOF

archive() {
  emacs --batch -Q -l "$work/archive.el" "$work/todo.org" "$@" 2>/dev/null
}

normalize() {
  sed -e 's|[^ ]*/todo\.org|/todo.org|g' \
    -e 's|^:ARCHIVE_TIME: .*|:ARCHIVE_TIME: 2026-12-14 Mon 10:00|' "$1"
}

# Three subtrees in a row, into a new archive file.
rm -f "$work"/todo.org*
cp "$here/source.org" "$work/todo.org"
archive 'Write report' '^\* Top level' 'Archive me'
normalize "$work/todo.org" >"$here/source_expected.org"
normalize "$work/todo.org_archive" >"$here/archive_expected.org"

# Into an empty archive file.
rm -f "$work"/todo.org*
printf '* A\nbody\n* B\n' >"$work/todo.org"
: >"$work/todo.org_archive"
archive '^\* A'
normalize "$work/todo.org_archive" >"$here/empty_archive_expected.org"

# Inherited tags that repeat: Emacs keeps the last occurrence.
rm -f "$work"/todo.org*
cp "$here/itags_source.org" "$work/todo.org"
archive '^\*\*\* C'
normalize "$work/todo.org_archive" >"$here/itags_archive_expected.org"
