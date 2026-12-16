#!/bin/sh
# Build /echo11-midnight.css from src/echo11-midnight.css.
# "M" at the start of a selector stands for .device[data-atmos=midnight].
set -eu
cd "$(dirname "$0")/.."
tmp="$(mktemp --suffix=.css)"
perl -pe 's/(^\s*|[,{}]\s*)M(?=[ .:{\[])/$1.device[data-atmos=midnight]/g' src/echo11-midnight.css > "$tmp"
npx --yes csso-cli@4.0.2 "$tmp" --output echo11-midnight.css
printf '%s\n' "/* Built from src/echo11-midnight.css by scripts/build-midnight.sh */" | cat - echo11-midnight.css > "$tmp"
mv "$tmp" echo11-midnight.css
