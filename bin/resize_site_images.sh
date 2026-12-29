#!/usr/bin/env bash
#
# Creates the screenshots of the landing page in the sizes it shows them, for
# normal, double and triple resolution. Run it after changing a screenshot in
# site/assets/images/ or a size in site/layouts/index.html, and commit the
# result. Needs ImageMagick.
#
# Lossless, because the usual compression blurs thin coloured text. Hugo
# cannot write lossless WebP.

set -euo pipefail

cd "$(dirname "$0")/../site"

rm -rf assets/images/sized
mkdir assets/images/sized

# Every use of the partial in the layout: name and width
grep -oE '"name" "[a-z-]+" "width" [0-9]+' layouts/index.html | tr -d '"' | sort -u |
    while read -r _ name _ width; do
        for factor in 1 2 3; do
            convert "assets/images/$name.png" -filter Lanczos -resize "$((width * factor))x" \
                +dither -colors 256 -define webp:lossless=true \
                "assets/images/sized/$name-$width@$factor.webp"
        done
    done
