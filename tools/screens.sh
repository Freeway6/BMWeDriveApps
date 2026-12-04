#!/bin/sh
# Every app on the car's whole centre display (tools/screen.js), each page in turn with demo data:
# preview/id8/<id>/screen-<n>.png (iDrive 8, 2880 x 960) and preview/id7/<id>/ (iDrive 7, 1920 x 720).
#
#   tools/screens.sh                 # every app
#   tools/screens.sh i4ev_charge     # one
set -e
cd "$(dirname "$0")/.."
apps="$*"
[ -n "$apps" ] || apps=$(ls apps)
for id in $apps; do
    python3 tools/build.py --preview-only "$id" >/dev/null
    for scr in id8:2880x960 id7:1920x720; do
        name=${scr%%:*}; size=${scr#*:}
        rm -rf "preview/$name/$id"
        # the first page after 3 s of demo data, then each page in turn (Next page), the Diagnostics page last
        node tools/screen.js "dist/$id" "preview/$name/$id" --screen "$size" --set diagPage=true wait=3 render \
            BTN_PAGE wait=1 render BTN_PAGE wait=1 render BTN_PAGE wait=1 render BTN_PAGE wait=1 render 2>&1 | grep '^screen' || true
    done
done
