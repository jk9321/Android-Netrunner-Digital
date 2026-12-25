#!/usr/bin/env bash
# The bot as one file: bundle.sh <out.mjs> [<esbuild command>]
set -euo pipefail
OUT="$1"
ESBUILD="${2:-npx esbuild}"
cd "$(dirname "$0")/../../.."
$ESBUILD src/datastream/bot/main.ts --bundle --platform=node --format=esm --target=node22 --define:__ALL_DECKS__=true --log-level=error --outfile="$OUT"
