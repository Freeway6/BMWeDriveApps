#!/bin/sh
# Each page on both centre displays, including diagnostics and settings.
#   tools/screens.sh [i4ev_charge ...]       DEMO=off for empty states
#   LANGUAGE_UI=en tools/screens.sh --docs   refresh the English README images (ImageMagick)
set -eu
cd "$(dirname "$0")/.."
docs=false
if [ "${1:-}" = --docs ]; then docs=true; shift; fi
lang=${LANGUAGE_UI:-de}
case "$lang" in
    en) gallery=docs/screenshots/en ;;
    de) gallery=docs/screenshots ;;
    *) echo "Use LANGUAGE_UI=en or LANGUAGE_UI=de" >&2; exit 1 ;;
esac
if "$docs"; then mkdir -p "$gallery"; fi
if [ "$#" -eq 0 ]; then set -- i4ev_charge i4ev_coach i4ev_precond i4ev_regen; fi
for id do
    case "$id" in
        i4ev_charge)  names="now curve log" ;;
        i4ev_precond) names="now plan history" ;;
        i4ev_regen)   names="now events braking drives" ;;
        i4ev_coach)   names="now speed conditions drives" ;;
        *) echo "Unknown app $id" >&2; exit 1 ;;
    esac
    python3 tools/build.py --preview-only "$id" >/dev/null
    for scr in id8:2880x960 id7:1920x720; do
        name=${scr%%:*}; size=${scr#*:}
        out="preview/$lang/${DEMO:-on}/$name/$id"
        if "$docs"; then
            if [ "$name" != id8 ]; then continue; fi
            out="preview/docs/$lang/$id"
        fi
        mkdir -p "$out"
        set -- --screen "$size" --set "language=$lang"
        if "$docs"; then set -- "$@" --set demo=on --set diagPage=false
        else set -- "$@" --set "demo=${DEMO:-on}" --set diagPage=true; fi
        count=0
        for page in $names; do
            if [ "$count" -gt 0 ]; then set -- "$@" BTN_PAGE; fi
            set -- "$@" render
            count=$((count + 1))
        done
        if ! "$docs"; then set -- "$@" BTN_PAGE render settings render; count=$((count + 2)); fi
        node tools/screen.js "dist/$id" "$out" "$@" >"$out/screens.log" 2>&1 || { cat "$out/screens.log"; exit 1; }
        grep '^screen ' "$out/screens.log"
        test "$(grep -c '^screen ' "$out/screens.log")" -eq "$count"
        if "$docs"; then
            i=0
            for page in $names; do
                convert "$out/screen-$i.png" -crop 2880x764+0+76 +repage -resize 1920x -strip \
                    "$gallery/${id#i4ev_}-$page.png"
                i=$((i + 1))
            done
        fi
    done
done
