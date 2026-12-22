#!/bin/sh
# Each software-rendered page once, including diagnostics. Run with DEMO=off for empty states.
#   tools/preview.sh [i4ev_charge ...]
set -eu
cd "$(dirname "$0")/.."
lang=${LANGUAGE_UI:-de}
case "$lang" in en|de) ;; *) echo "Use LANGUAGE_UI=en or LANGUAGE_UI=de" >&2; exit 1 ;; esac
if [ "$#" -eq 0 ]; then set -- i4ev_charge i4ev_coach i4ev_precond i4ev_regen; fi
for id do
    python3 tools/build.py --preview-only "$id" >/dev/null
    out="preview/$lang/${DEMO:-on}/software/$id"
    mkdir -p "$out"
    pages=5
    if [ "$id" = i4ev_precond ] || [ "$id" = i4ev_charge ]; then pages=4; fi
    # hu-stub writes the first frame at startup and another on each page change.
    set --
    while [ "$#" -lt "$((pages - 1))" ]; do set -- "$@" BTN_PAGE; done
    node kit/tools/preview.js "dist/$id" "$out" --set renderer=software --set diagPage=true \
        --set "language=$lang" --set "demo=${DEMO:-on}" "$@" >"$out/preview.log" 2>&1 || { cat "$out/preview.log"; exit 1; }
    grep '^frame ' "$out/preview.log"
    test "$(grep -c '^frame ' "$out/preview.log")" -eq "$pages"
done
