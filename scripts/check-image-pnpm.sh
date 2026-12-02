#!/usr/bin/env bash
# Builds the image's deps stage and checks that the pnpm it leaves on PATH is the one package.json
# `packageManager` pins, however the Dockerfile gets it: corepack's shim (corepack checks the pinned
# sha512), reporting the pinned version. The version alone is not enough: any pnpm 10 switches
# itself to `packageManager`, without the hash check. It reads the stage's final state, so a pnpm
# used earlier in the stage and replaced by the shim afterwards is not seen.
# Usage: scripts/check-image-pnpm.sh <tag for the deps stage>
set -euo pipefail

tag="${1:?usage: check-image-pnpm.sh <tag for the deps stage>}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

fail() { echo "FAIL: $1"; exit 1; }

want="$(node -p 'require(process.argv[1]).packageManager.replace(/^pnpm@/, "").replace(/\+.*$/, "")' \
  "$root/package.json")"

docker build --quiet --target deps -t "$tag" "$root" >/dev/null
# An assignment, not `read < <(...)`, so a failed `docker run` stops the script under `set -e`.
found="$(docker run --rm -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 "$tag" \
  sh -c 'printf "%s %s\n" "$(readlink -f "$(command -v pnpm)")" "$(pnpm --version)"')"
read -r bin got <<<"$found"

case "$bin" in
  */corepack/dist/pnpm.js) ;;
  *) fail "pnpm on PATH in the deps stage is ${bin:-missing}, not corepack's shim" ;;
esac
[ "$got" = "$want" ] || fail "the deps stage runs pnpm ${got:-unknown}, packageManager pins $want"
echo "ok: the deps stage runs corepack's pnpm $got"
