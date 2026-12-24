#!/usr/bin/env bash
# Runs the built site image and checks routing, headers and the runtime user.
# Usage: scripts/smoke-image.sh <image-ref>
set -Eeuo pipefail
trap 'code=$?; [ "$BASH_SUBSHELL" -gt 0 ] || echo "FAIL: line $LINENO ended with status $code" >&2' ERR

image="${1:?usage: smoke-image.sh <image-ref>}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# First matches are taken with `sed -n 1p`, which reads to the end, so the writer never meets a closed pipe.
# pipefail would report that broken pipe (141), and the `||` after an assignment would hide it or blame another cause.
# A `grep` with no match also fails its pipeline, which would end the script before the check below it can say why:
# `|| true` leaves the value empty for that check.
marker="$(grep -o '<title>[^<]*' "$root/dist/client/404.html" | sed -n 1p | sed 's/^<title>//')" || true
[ -n "$marker" ] || { echo "FAIL: no <title> in dist/client/404.html"; exit 1; }

cid=""
tmp="$(mktemp -d)"
cleanup() {
  [ -z "$cid" ] || docker rm -f "$cid" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

fail() { echo "FAIL: $1"; exit 1; }
ok() { echo "ok: $1"; }

# ROADMAP_OFFLINE keeps the roadmap on the committed snapshot, so the check never waits on GitHub.
cid="$(docker run -d -e ROADMAP_OFFLINE=1 -p 127.0.0.1::8080 "$image")" || fail "container starts"
port="$(docker port "$cid" 8080/tcp | sed -n 1p | sed 's/.*://')" || fail "container publishes port 8080"
[ -n "$port" ] || fail "container publishes port 8080" # curl reads an empty port as 80
base="http://127.0.0.1:$port"

ready=""
for _ in $(seq 1 20); do
  if curl -fsS -o /dev/null "$base/" 2>/dev/null; then ready=1; break; fi
  sleep 0.5
done
[ -n "$ready" ] || fail "/ answers within 10s"

# Fetches a path, leaving status in $status, headers in $tmp/h, body in $tmp/b.
get() {
  status="$(curl -sS -D "$tmp/h" -o "$tmp/b" -w '%{http_code}' "$base$1")"
}
header() { grep -i "^$1:" "$tmp/h" | sed -n 1p | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }

get /
[ "$status" = 200 ] || fail "/ returns 200 (got $status)"
grep -q '<title>' "$tmp/b" || fail "/ body contains <title>"
ok "/ returns 200 with a title"
cp "$tmp/b" "$tmp/index.html"
cp "$tmp/h" "$tmp/index.h"

[ "$(header Cache-Control)" = "no-cache" ] || fail "/ Cache-Control is no-cache"
ok "/ Cache-Control: no-cache"
[ "$(header X-Content-Type-Options)" = "nosniff" ] || fail "/ X-Content-Type-Options is nosniff"
ok "/ X-Content-Type-Options: nosniff"
[ "$(header Referrer-Policy)" = "strict-origin-when-cross-origin" ] || fail "/ Referrer-Policy"
ok "/ Referrer-Policy: strict-origin-when-cross-origin"
server="$(header Server)" || true # no Server header shows no version either
[[ "$server" != *[0-9]* ]] || fail "/ Server header names no version"
ok "/ Server has no version"

# The landing and the roadmap are rendered on each request, with the same headers.
get /roadmap/
[ "$status" = 200 ] || fail "/roadmap/ returns 200 (got $status)"
grep -q 'data-testid="as-of"' "$tmp/b" || fail "/roadmap/ shows when its data was fetched"
[ "$(header Cache-Control)" = "no-cache" ] || fail "/roadmap/ Cache-Control is no-cache"
[ "$(header X-Content-Type-Options)" = "nosniff" ] || fail "/roadmap/ X-Content-Type-Options is nosniff"
ok "/roadmap/ is rendered with the security headers"

get /docs/
[ "$status" = 200 ] || fail "/docs/ returns 200 (got $status)"
ok "/docs/ returns 200"

# Share cards are rendered at build time; each page's og:image must point at one that exists.
grep -q 'property="og:image" content="https://moralang.org/og/index.png"' "$tmp/index.html" ||
  fail "/ links the landing share card"
get /og/index.png
[ "$status" = 200 ] || fail "/og/index.png returns 200 (got $status)"
[ "$(header Content-Type)" = "image/png" ] || fail "/og/index.png is a PNG (got $(header Content-Type))"
ok "/ has a share card"

get /docs/install/
grep -q 'property="og:image" content="https://moralang.org/og/docs/install.png"' "$tmp/b" ||
  fail "/docs/install/ links its own share card"
get /og/docs/install.png
[ "$status" = 200 ] || fail "/og/docs/install.png returns 200 (got $status)"
[ "$(header Content-Type)" = "image/png" ] || fail "/og/docs/install.png is a PNG (got $(header Content-Type))"
ok "/docs/install/ has a share card"

curl -sS -o /dev/null -H 'Range: bytes=10-5' "$base/docs/" || true
get /docs/
[ "$status" = 200 ] || fail "the server still answers after an inverted Range header (got $status)"
ok "an inverted Range header does not stop the server"

get '/_image?href=/brand/favicon-32.png'
[ "$status" = 404 ] || fail "/_image returns 404 (got $status)"
ok "Astro's built-in routes are not served"

get /roadmap
[ "$status" = 301 ] || fail "/roadmap returns 301 (got $status)"
[ "$(header Location)" = "/roadmap/" ] || fail "/roadmap Location is /roadmap/ (got $(header Location))"
ok "/roadmap redirects to /roadmap/"

get /docs
[ "$status" = 301 ] || fail "/docs returns 301 (got $status)"
[ "$(header Location)" = "/docs/" ] || fail "/docs Location is /docs/ (got $(header Location))"
ok "/docs redirects to /docs/"

get /no-such-page/
[ "$status" = 404 ] || fail "/no-such-page/ returns 404 (got $status)"
grep -qF "$marker" "$tmp/b" || fail "404 body contains '$marker'"
ok "/no-such-page/ returns the 404 page"
if grep -q 'property="og:image"' "$tmp/b"; then fail "/no-such-page/ links no share card"; fi
ok "/no-such-page/ links no share card"

css="$(grep -o '/_astro/[^"]*\.css' "$tmp/index.html" | sed -n 1p)" || true
[ -n "$css" ] || fail "/ references a /_astro css file"
get "$css"
[ "$status" = 200 ] || fail "$css returns 200 (got $status)"
[ "$(header Cache-Control)" = "public, max-age=31536000, immutable" ] || fail "$css Cache-Control is immutable"
ok "$css is cached as immutable"
[ "$(header X-Content-Type-Options)" = "nosniff" ] || fail "$css keeps security headers"
ok "$css keeps security headers"
status="$(curl -sS -H 'Accept-Encoding: gzip' -D "$tmp/h" -o /dev/null -w '%{http_code}' "$base$css")"
[ "$(header Content-Encoding)" = "gzip" ] || fail "$css is served gzipped to a client that accepts it"
ok "$css is served gzipped"

uid="$(docker exec "$cid" id -u)"
[ "$uid" != 0 ] || fail "container user is not root"
ok "container runs as uid $uid"
