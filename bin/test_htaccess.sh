#!/usr/bin/env bash
#
# Checks .htaccess in a real Apache: which page every kind of address gets,
# with and without the static landing page. Needs Docker and curl.

set -euo pipefail

cd "$(dirname "$0")/.."

docroot=$(mktemp -d)
container=
cleanup() {
    [ -z "$container" ] || docker rm -f "$container" >/dev/null
    rm -rf "$docroot"
}
trap cleanup EXIT

cp .htaccess "$docroot/"
mkdir "$docroot/images"
for file in index.html home.html privacy-policy.html documentation.html service-worker.js; do
    echo "$file" >"$docroot/$file"
done
chmod -R a+rX "$docroot"

container=$(docker run -d -p 127.0.0.1::80 -v "$docroot:/usr/local/apache2/htdocs:ro" httpd:2.4 sh -c '
    sed -i -e "s/^#\(LoadModule rewrite_module\)/\1/" -e "s/AllowOverride None/AllowOverride All/" conf/httpd.conf
    exec httpd-foreground')
base="http://$(docker port "$container" 80/tcp | head -1)"
curl -fsS -o /dev/null --retry 20 --retry-delay 1 --retry-all-errors "$base/index.html"

failures=0
check() {
    local description=$1 expected=$2 actual=$3
    if [ "$expected" = "$actual" ]; then
        echo "ok      $description"
    else
        echo "FAILED  $description: expected '$expected', got '$actual'"
        failures=$((failures + 1))
    fi
}
serves() { check "$1 -> $2" "$2" "$(curl -sS "$base$1")"; }
header() {
    local value
    value=$(curl -sS -o /dev/null -D - "$base$1" | tr -d '\r' | sed -n "s/^$2: //Ip")
    check "$1 $2: ${3:-(none)}" "$3" "$value"
}

app_addresses=(
    '/index.html' '/?code=abc&state=def' '/?error=access_denied'
    '/?captureFile=%2Ftodo.org&captureTemplateName=Inbox' '/files' '/files/a%20b'
    '/file/todo.org' '/file/dir/todo.org' '/sample' '/sign_in' '/settings' '/unknown'
)

echo "With the landing page:"
serves / home.html
for address in "${app_addresses[@]}"; do serves "$address" index.html; done
serves /documentation.html documentation.html
serves /privacy-policy.html privacy-policy.html
header /privacy-policy Location "$base/privacy-policy.html"
header / X-Robots-Tag ''
header /privacy-policy.html X-Robots-Tag ''
header /documentation.html X-Robots-Tag ''
header /index.html X-Robots-Tag noindex
header /sample X-Robots-Tag noindex
header / Cache-Control 'public, max-age=300, must-revalidate'
header /index.html Cache-Control 'public, max-age=300, must-revalidate'
header /service-worker.js Cache-Control 'no-store, no-cache, must-revalidate, max-age=0'

echo "Without the landing page:"
rm "$docroot/home.html" "$docroot/privacy-policy.html"
serves / index.html
serves /privacy-policy index.html
for address in "${app_addresses[@]}"; do serves "$address" index.html; done

if [ "$failures" -gt 0 ]; then
    echo >&2 "$failures checks failed"
    exit 1
fi
