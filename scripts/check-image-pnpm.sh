#!/usr/bin/env bash
# Builds the image's deps stage and checks that the pnpm in it is the one package.json
# `packageManager` pins, whatever the Dockerfile does to get it: the `pnpm` on PATH is corepack's
# shim (corepack checks the pinned sha512), and it reports the pinned version. The version alone is
# not enough: any pnpm 10 switches itself to `packageManager`, without the hash check.
# Usage: bash scripts/check-image-pnpm.sh [image tag for the deps stage]
set -euo pipefail

tag="${1:-mora-site:deps}"
want="$(node -p "require('./package.json').packageManager.replace(/^pnpm@/, '').replace(/\+.*$/, '')")"

docker build --quiet --target deps -t "$tag" . >/dev/null
read -r bin got < <(docker run --rm -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 "$tag" \
  sh -c 'printf "%s %s\n" "$(readlink -f "$(command -v pnpm)")" "$(pnpm --version)"')

case "$bin" in
  */corepack/dist/pnpm.js) ;;
  *)
    echo "check-image-pnpm: pnpm on PATH is $bin, not corepack's shim" >&2
    exit 1
    ;;
esac
if [ "$got" != "$want" ]; then
  echo "check-image-pnpm: the deps stage runs pnpm $got, packageManager pins $want" >&2
  exit 1
fi
echo "check-image-pnpm: ok, pnpm $got"
