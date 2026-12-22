#!/usr/bin/env python3
"""Build a bilingual MGU package per app, offline and from source.

    python3 tools/build.py i4ev_charge   # on a head unit with its local donor SDK
    python3 tools/build.py --preview-only  # all apps on a PC, no SDK or archives

The Store supplies the SDK on the unit. Do not redistribute that SDK or the resulting
local archives. The English base resources and German translations share an app id,
version and settings file. Both languages use the same extended Latin font atlases.
"""
import argparse
import json
import os
import shutil
import sys
from pathlib import Path

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(ROOT, 'lib')
APPS = os.path.join(ROOT, 'apps')
LANGUAGE = 'de'
sys.path.insert(0, os.path.join(ROOT, 'kit', 'tools'))
import build as kit  # noqa: E402  (kit/tools/build.py)


# A clean staging directory prevents files from an older checkout or a local
# companion build from slipping into any Store package.
MODULES = ('charge', 'coach', 'core', 'demo', 'forecast', 'hv', 'i18n', 'link',
           'model', 'phys', 'regen', 'signals', 'trip', 'ui')


def stage_app(app_id):
    dest = os.path.join(kit.APPS, app_id)
    shutil.rmtree(dest, ignore_errors=True)
    os.makedirs(dest)
    for name in ('app.json', 'main.js', 'icon.png'):
        shutil.copy(os.path.join(APPS, app_id, name), dest)
    shutil.copy(os.path.join(ROOT, 'LICENSE'), dest)
    shutil.copy(os.path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), os.path.join(dest, 'NOTICE'))
    for module in MODULES:
        shutil.copy(os.path.join(LIB, 'ev_' + module + '.js'), dest)


def stage_kit():
    """Stage the extended Latin atlases and the parts of the kit the build reads."""
    st = os.path.join(ROOT, 'dist', '.kit-' + LANGUAGE)
    shutil.rmtree(st, ignore_errors=True)
    os.makedirs(os.path.join(st, 'tools'))
    shutil.copytree(os.path.join(ROOT, 'kit', 'runtime'), os.path.join(st, 'runtime'))
    shutil.copy(os.path.join(ROOT, 'kit', 'LICENSE'), os.path.join(st, 'runtime'))
    shutil.copytree(os.path.join(ROOT, 'kit', 'platform'), os.path.join(st, 'platform'))
    shutil.copytree(os.path.join(ROOT, 'kit', 'tools', 'oapgen'), os.path.join(st, 'tools', 'oapgen'))
    fonts = os.path.join(ROOT, 'i18n', 'fonts', LANGUAGE)
    for f in os.listdir(fonts):
        shutil.copy(os.path.join(fonts, f), os.path.join(st, 'runtime', 'fonts', f))
    # The translated strings go into locale.json. Drop the kit's unrelated languages.
    shutil.rmtree(os.path.join(st, 'runtime', 'locales'))
    kit.KIT = st
    kit.APPS = os.path.join(ROOT, 'dist', '.apps')


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--preview-only', action='store_true')
    p.add_argument('apps', nargs='*')
    a = p.parse_args()
    ids = a.apps or sorted(d for d in os.listdir(APPS) if os.path.exists(os.path.join(APPS, d, 'app.json')))
    stage_kit()
    german = json.loads((Path(ROOT) / "i18n" / "de.json").read_text(encoding="utf-8"))
    for i in ids:
        if not i.isidentifier() or not os.path.isfile(os.path.join(APPS, i, 'app.json')):
            p.error('Unknown app: ' + i)
        stage_app(i)
        kit.build(i, preview_only=a.preview_only, german=german)


if __name__ == '__main__':
    main()
