#!/bin/sh
# Builds the two 2027 stylesheets from their readable sources in src/.
#   M at the start of a selector -> .device[data-atmos=midnight]   (Phase 1 look)
#   U at the start of a selector -> .device[data-ui="2027"]         (2027 structure)
set -eu
cd "$(dirname "$0")/.."
build() {
  src="$1"; out="$2"; tmp="$(mktemp --suffix=.css)"
  perl -pe 's/(^\s*|[,{}]\s*)M(?=[ .:{\[])/$1.device[data-atmos=midnight]/g; s/(^\s*|[,{}]\s*)U(?=[ .:{\[#])/$1.device[data-ui="2027"]/g' "$src" > "$tmp"
  npx --yes csso-cli@4.0.2 "$tmp" --output "$out"
  printf '%s\n' "/* Built from $src by scripts/build-midnight.sh */" | cat - "$out" > "$tmp"
  mv "$tmp" "$out"
}
build src/echo11-midnight.css echo11-midnight.css
build src/echo11-2027.css echo11-2027.css
