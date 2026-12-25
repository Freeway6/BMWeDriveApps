# kit/

The MGU App Kit of [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps)
(MIT, `LICENSE`), taken at the commit in `UPSTREAM_COMMIT`: only what building, running and previewing these apps
needs. Local changes carry the marker `[BMWeDriveApps]`.

- `runtime/display.js` – iDrive 8's screen is wider than the page scaled to its height. `_place()` works out the
  room beside the page (`place.wide`), and `canvas()` hands it to the app as `cv.wide` = `{ l, r }` in the page's
  px, or `null` (iDrive 7, the PNG path, sheets). The page stays centred, so an app that does not read it looks as
  before. `lib/ev_ui.js` (`span`, `cols`, `panel`) lays the apps' panels out across it. On iDrive 8 the full-screen
  placement and button bar agree even when a standard layout was saved on iDrive 7.
- `runtime/gauges.js` – larger page tabs on wide displays, chart axis sizing, single data points, signed areas
  and dashes with consistent lengths across different sampling rates.
- `runtime/themes.js` – the eDrive Blau colour scheme.
- `runtime/mgu.js` and `tools/build.py` preserve saved themes, omit the iDrive 7 layout setting on iDrive 8
  and keep the locale-specific decimal separator when converting short distances to miles.
- `runtime/i18n.js` supports exact message lookup and changing the UI language in bilingual packages.
  `runtime/mgu.js` exposes a settings refresh for the native HMI. `tools/build.py` supplies both RHMI text
  bundles, the differences for runtime language changes, author and licence information. The build selects
  the native UI and resource groups from each app's `mguHmi` list. All four i4 apps specify only `ID8`.
  `runtime/fonts/UFL.txt` carries the Ubuntu Font Licence.
- `runtime/sheet.js` – six complete settings rows, including the kit's QR log.
- `runtime/qrlog.js` translates the local log viewer's page and size labels at draw time.
- `tools/preview.js` reports the language selected with `--set language=de` or `--set language=en`.

## Files

- `runtime/` – what an app runs on (screens, drawing, settings, UDS over the head unit's diagnostic link, fonts)
- `platform/` – the app permissions every package carries
- `tools/build.py` (+ `pack_data.py`, `localize.py`, `locale-revisions.json`, `oapgen/`) – builds an app;
  `tools/build.py` in the repository root stages a clean app with selected modules from `lib/`,
  both languages, notices and extended Latin font atlases in `dist/`.
- `tools/preview.js`, `tools/hu-stub.js` – run a built app on a PC with demo data (`tools/preview.sh`)
- `tools/extract_sdk.js`, `check_signals.py`, `sigdoc.py`, `make_icon.js` – SDK and signal helpers
- `tools/bake_fonts.py` – the glyph baker; `tools/bake_german.py` in the repository root uses it for the German
  atlases in `i18n/fonts/de`

To update the kit, copy the same files from a newer idrive7-apps checkout, write its commit into
`UPSTREAM_COMMIT` and reapply the relevant local changes above. Run `node test/run.js`, `node test/ui.js`,
`tools/preview.sh` and `tools/screens.sh`. The idrive7-apps README documents writing apps, signals and the emulator.
