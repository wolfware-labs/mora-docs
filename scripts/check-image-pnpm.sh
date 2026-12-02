#!/usr/bin/env bash
# Builds the image's deps stage and checks that its pnpm is the one package.json `packageManager`
# pins: the `pnpm` on PATH is corepack's shim (corepack checks the pinned sha512), the shim answers
# with the pinned version without network (so the stage itself fetched it through corepack; the probe
# cannot), and node_modules/.modules.yaml records that the install ran that version. The version on
# PATH alone is not enough: any pnpm 10 switches itself to `packageManager`, without the hash check.
# Not seen: an install run by a pnpm 10 that switched itself to the pinned version (its own download,
# no corepack hash check) in a stage that also caches that version through corepack, before or after
# the install.
# Usage: scripts/check-image-pnpm.sh <tag for the deps stage>
set -euo pipefail

tag="${1:?usage: check-image-pnpm.sh <tag for the deps stage>}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

fail() { echo "FAIL: $1"; exit 1; }

want="$(node -p 'require(process.argv[1]).packageManager.replace(/^pnpm@/, "").replace(/\+.*$/, "")' \
  "$root/package.json")"

docker build --quiet --target deps -t "$tag" "$root" >/dev/null
# An assignment, not `read < <(...)`, so a failed `docker run` stops the script under `set -e`.
found="$(docker run --rm --network none -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 "$tag" sh -c '
  printf "%s|%s|%s\n" "$(readlink -f "$(command -v pnpm)")" "$(pnpm --version 2>/dev/null)" \
    "$(sed -nE "s/^[[:space:]]*\"?packageManager\"?:[[:space:]]*\"?([^\",[:space:]]+).*/\\1/p" \
      node_modules/.modules.yaml 2>/dev/null | head -n 1)"')"
# pnpm 10 writes .modules.yaml as JSON and older pnpm as block YAML; the sed reads the
# packageManager field in either form.
# A separator that no field holds, so an empty field does not shift the others.
IFS="|" read -r bin got installed <<<"$found"

case "$bin" in
  */corepack/dist/pnpm.js) ;;
  *) fail "pnpm on PATH in the deps stage is ${bin:-missing}, not corepack's shim" ;;
esac
[ "$got" = "$want" ] || fail "offline, the deps stage's pnpm is ${got:-not cached}, packageManager pins $want"
[ "$installed" = "pnpm@$want" ] || fail "node_modules was installed by ${installed:-an unknown pnpm}, not pnpm@$want"
echo "ok: the deps stage installed with corepack's pnpm $got"
