# kit/

The MGU App Kit of [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps)
(MIT, `LICENSE`), taken at the commit in `UPSTREAM_COMMIT`: only what building, running and previewing these apps
needs. One local change, marked `[BMWeDriveApps]` in the code:

- `runtime/display.js` – iDrive 8's screen is wider than the page scaled to its height. `_place()` works out the
  room beside the page (`place.wide`), and `canvas()` hands it to the app as `cv.wide` = `{ l, r }` in the page's
  px, or `null` (iDrive 7, the PNG path, sheets). The page stays centred, so an app that does not read it looks as
  before. `lib/ev_ui.js` (`span`, `cols`, `wide`, `fit`) lays the apps' panels out across it.

- `runtime/` – what an app runs on (screens, drawing, settings, UDS over the head unit's diagnostic link, fonts)
- `platform/` – the app permissions every package carries
- `tools/build.py` (+ `pack_data.py`, `localize.py`, `locale-revisions.json`, `oapgen/`) – builds an app;
  `tools/build.py` in the repository root calls it after copying `lib/` into the app, on a copy of this folder
  with the German atlases and catalog of `i18n/` (dist/.kit-de)
- `tools/preview.js`, `tools/hu-stub.js` – run a built app on a PC with demo data (`tools/preview.sh`)
- `tools/extract_sdk.js`, `check_signals.py`, `sigdoc.py`, `make_icon.js` – SDK and signal helpers
- `tools/bake_fonts.py` – the glyph baker; `tools/bake_german.py` in the repository root uses it for the German
  atlases in `i18n/fonts/de`

To update: copy the same files from a newer idrive7-apps checkout, write its commit into `UPSTREAM_COMMIT`, apply
the local change above again (unless upstream has its own by then), then run `node test/run.js`, `tools/preview.sh`
and `tools/screens.sh`. Its full documentation (writing apps, signals, the emulator) is in
the idrive7-apps README.
