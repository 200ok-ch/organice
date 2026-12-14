#!/usr/bin/env bash

if ! [ -e README.org ]; then
    echo >&2 "Error: Please run this script from top of the organice repository."
    exit 1
fi

if ! which pandoc >/dev/null 2>&1; then
    echo >&2 "Error: You need pandoc installed to build the docs."
    exit 1
fi

# The SETUPFILE is based on:
# https://raw.githubusercontent.com/fniessen/org-html-themes/master/org/setup/html-theme-readtheorg.setup (pinned, see doc/setupfile).
# It normally wouldn't be necessary to download it into this
# repository, however, CircleCI at some point refused to download the
# file for months. Therefore, now it's included in the repository.
echo "#+SETUPFILE: doc/setupfile" > documentation.org

# Concatenate the sources. README.org: drop its own centred <h1> (the
# page has the #+title as its title) and fill in the repository link.
# In all files, replace absolute links to this page with only the
# anchor part (#787). No `sed -i`, so this works with BSD and GNU sed.
{
    grep -v '^#+html: <h1 align="center">' README.org | \
        sed -e 's/# REPO_PLACEHOLDER/Code repository: https:\/\/github.com\/200ok-ch\/organice/'
    cat WIKI.org CONTRIBUTING.org AI_POLICY.org
    pandoc -f markdown -t org CODE_OF_CONDUCT.md
} | sed -e 's/https:\/\/organice.200ok.ch\/documentation.html#/#/g' \
    >> documentation.org

# Remove a previous result, so a failed export cannot pass as success.
rm -f documentation.html
emacs documentation.org -l ./doc/org2html/init.el --batch  --funcall org-html-export-to-html --kill

html="`pwd`/documentation.html"
if [ -e "$html" ]; then
    echo "Documentation written to file://$html"
else
    echo >&2 "Error: failed to build documentation"
    exit 1
fi
