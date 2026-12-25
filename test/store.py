#!/usr/bin/env python3
"""Check the Store's repo-tree inputs and final archive layout without BMW code.

Run with python3 test/store.py. Each build sees only its declared paths, one app
and an inert two-file SDK stand-in. The temporary packages cannot run on a car.
"""
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
REPO = json.loads((ROOT / 'mgu-repo.json').read_text(encoding='utf-8'))
APPS = REPO['apps']
BUILD = APPS['build']
GERMAN = json.loads((ROOT / 'i18n/de.json').read_text(encoding='utf-8'))
HMI = ['ID8']
TITLES = {
    'i4ev_charge': 'Charge Curve', 'i4ev_coach': 'Efficiency Coach',
    'i4ev_precond': 'Preconditioning', 'i4ev_regen': 'Regeneration',
}
FORBIDDEN = re.compile(rb'ev_(?:live|roots)|i4laden://|workers\.dev|LiveLink|iPhone|Apple Watch|mguInternet|liveEvery', re.I)


def folders():
    return sorted(ROOT.glob(APPS['path']))


def inputs(work, folder, alternate):
    """Simulate a public branch checkout, including the Store's ID collision rule."""
    for rel in BUILD['shared'] + [BUILD['python']]:
        src, dest = ROOT / rel, work / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        if src.is_dir():
            shutil.copytree(src, dest, ignore=shutil.ignore_patterns('__pycache__'))
        else:
            shutil.copyfile(src, dest)
    app_id = folder.name + ('2' if alternate else '')
    app = work / folder.parent.name / app_id
    app.mkdir(parents=True)
    spec = json.loads((folder / APPS['manifest']).read_text(encoding='utf-8'))
    spec['id'] = app_id
    (app / APPS['manifest']).write_text(json.dumps(spec), encoding='utf-8')
    for file in ('main.js', APPS['icon']):
        shutil.copyfile(folder / file, app / file)
    # A previous in-place build may have left these in a developer checkout.
    (app / 'ev_live.js').write_text('throw new Error("old companion")')
    sdk = work / BUILD['sdk']
    sdk.mkdir()
    (sdk / 'index.js').write_text('throw new Error("Package test fixture, no BMW SDK");')
    (sdk / 'package.json').write_text('{"name":"oap-sdk","version":"0.0.0-fixture"}')
    return spec


class Store(unittest.TestCase):
    def test_listing(self):
        self.assertEqual(REPO['schema'], 1)
        self.assertEqual({folder.name for folder in folders()}, set(TITLES))
        self.assertTrue(APPS['uninstallable'])
        self.assertEqual(APPS.get('mguHmi', HMI), HMI)
        self.assertFalse(BUILD.get('network'))
        self.assertNotIn(BUILD['sdk'], BUILD['shared'])
        for path in BUILD['shared']:
            self.assertNotIn(path, ('ios', 'lib', 'relay', 'tools'))
            self.assertNotRegex(path.encode(), FORBIDDEN)
        icons = set()
        for folder in folders():
            spec = json.loads((folder / APPS['manifest']).read_text(encoding='utf-8'))
            self.assertEqual(folder.name, spec['id'])
            self.assertRegex(spec['id'], r'^i4ev_[a-z0-9_]+$')
            self.assertRegex(spec['version'], r'^\d+\.\d+\.\d+$')
            self.assertEqual(spec['mguHmi'], HMI)
            self.assertEqual(spec['title'], TITLES[folder.name])
            self.assertEqual(spec['texts']['de']['title'], spec['title'])
            self.assertNotEqual(spec['texts']['de']['description'], spec['description'])
            self.assertTrue(spec['description'] and spec['texts']['de']['description'])
            self.assertFalse(spec.get('assets') or spec.get('internet'))
            self.assertNotIn('live', spec['config'])
            for item in spec['settings']:
                self.assertIn(item['label'], GERMAN)
                if item.get('group'):
                    self.assertIn(item['group'], GERMAN)
            icon = (folder / APPS['icon']).read_bytes()
            icons.add(icon)
            self.assertLessEqual(len(icon), 128 * 1024)
            self.assertEqual(icon[:8], b'\x89PNG\r\n\x1a\n')
            self.assertEqual(struct.unpack('>II', icon[16:24]), (140, 140))
        self.assertEqual(len(icons), len(TITLES), 'each app must have a distinct launcher icon')

    def test_translations(self):
        for en, de in GERMAN.items():
            tokens = r'\{\d+\}'
            self.assertEqual(sorted(re.findall(tokens, en)), sorted(re.findall(tokens, de)), en)
            self.assertEqual(de, GERMAN.get(de, de), 'a second pass through the renderer must preserve ' + de)
        # Cover message literals, placeholders, and page headings translated on each draw.
        files = [f / 'main.js' for f in folders()] + [ROOT / 'lib/ev_ui.js']
        for file in files:
            text = file.read_text(encoding='utf-8')
            names = re.search(r'const NAMES = \{(.*)\};', text)
            for msg in re.findall(r"'([^']+)'", names[1] if names else '') + re.findall(r"\btr\('([^']+)'", text):
                self.assertIn(msg.replace(r'\n', '\n'), GERMAN, file.name + ': ' + msg)

    def test_packages(self):
        for folder in folders():
            for alternate in (False, True):
                with self.subTest(app=folder.name, alternate=alternate), tempfile.TemporaryDirectory() as tmp:
                    work = Path(tmp)
                    spec = inputs(work, folder, alternate)
                    substitutions = dict(id=spec['id'], version=spec['version'], dir='apps/' + spec['id'])
                    args = [x.format(**substitutions) for x in BUILD['args']]
                    out = work / BUILD['output'].format(**substitutions)
                    env = dict(os.environ, MGU_SOMEIP_CATALOG=str(work / 'absent'))
                    subprocess.run([sys.executable, BUILD['python'], *args], cwd=work, check=True, timeout=60, env=env)
                    self.assertEqual(out.name, '{id}@{version}.tgz'.format(**spec))
                    with tarfile.open(out, 'r:gz') as archive:
                        self.assert_package(archive, spec, (folder / APPS['icon']).read_bytes())
                        # The flat installer must select the same layout as the Store.
                        with tarfile.open(out.with_suffix('.mgu'), 'r:gz') as installer:
                            for name in ('application.xml', 'uiDescription.json'):
                                native = archive.extractfile('package/rhmiData/uiDescriptions/ID8/' + name)
                                flat = installer.extractfile('rhmiData/uiDescription/' + name)
                                self.assertEqual(native.read(), flat.read())

    def assert_package(self, archive, spec, icon):
        def read(name):
            return json.load(archive.extractfile('package/' + name))

        pkg, app = read('package.json'), read('javascript/kit/app-spec.json')
        for obj, key in [(pkg, 'name'), (app, 'id')]:
            self.assertEqual(obj[key], spec['id'])
            self.assertEqual(obj['version'], spec['version'])
        self.assertEqual(pkg['mguHmi'], HMI)
        self.assertIn(spec['id'], read('config/base.json')['settings'])
        self.assertEqual(app['settings'][0]['key'], 'language')
        self.assertEqual(app['settings'][0]['default'], 'auto')
        self.assertNotIn('live', [s['key'] for s in app['settings']])
        for member in archive:
            if member.isfile():
                self.assertNotRegex(member.name.encode(), FORBIDDEN)
                if member.name.endswith(('.js', '.json')):
                    self.assertIsNone(FORBIDDEN.search(archive.extractfile(member).read()), member.name)
        for name in ('app.js', 'ev_forecast.js', 'LICENSE', 'NOTICE', 'kit/LICENSE', 'kit/fonts/UFL.txt'):
            self.assertIn('package/javascript/' + name, archive.getnames())
        signals = read('manifest.json')['proxies']
        for name, value in spec['signals'].items():
            if 'currentDisplayLanguage' in value:
                self.assertTrue(value['_optional'])
                self.assertEqual(signals[name]['attributes'], {'currentDisplayLanguage': 'rs'})
        rhmi = read('rhmiData/application.json')['application']
        self.assertEqual(rhmi['name'], spec['id'])
        self.assertEqual([x['hmi'] for x in rhmi['uiDescriptions']], [HMI])
        self.assertEqual([x['hmi'] for x in rhmi['variantGroups']], [HMI])
        self.assertFalse(any('/uiDescriptions/ID7/' in path for path in archive.getnames()))
        entry = rhmi['entryPoints'][0]
        common = 'rhmiData/variantGroups/Common/'
        packaged_icon = archive.extractfile('package/' + common + 'images/' + entry['icon'])
        self.assertEqual(packaged_icon.read(), icon)
        title = entry['textId']
        main_title = 'SID_' + spec['id'].upper() + '_MAIN_TITLE'
        self.assertEqual(app['title'], spec['title'])
        self.assertEqual(app['screens'][0]['title'], spec['title'])
        loc = read('javascript/kit/locale.json')
        self.assertEqual(loc['strings'], GERMAN)
        self.assertEqual(loc['language'], 'en')
        required = {title, main_title}
        for ui_entry in rhmi['uiDescriptions']:
            self.assertEqual(ui_entry['applicationFilePath'], './uiDescriptions/ID8/application.xml')
            self.assertEqual(ui_entry['uiDescriptionFilePath'], './uiDescriptions/ID8/uiDescription.json')
            ui = read('rhmiData/' + ui_entry['uiDescriptionFilePath'].removeprefix('./'))
            self.assertIn('KIT_HMI_ID8', json.dumps(ui))
            ids = re.findall(r'"value": "(SID_[A-Z0-9_]+)"', json.dumps(ui))
            self.assertIn(main_title, ids)
            required.update(ids)
        texts = 'package/' + common + 'texts/'
        tags = [Path(p).stem for p in archive.getnames() if p.startswith(texts) and p.endswith('.json')]
        self.assertTrue({'de_DE', 'en_GB', 'en_US', 'fr_FR'}.issubset(tags))
        for tag in tags:
            lang = 'de' if tag.startswith('de_') else 'en'
            strings = read(common + 'texts/' + tag + '.json')
            self.assertFalse(any('iDrive 7' in value for value in strings.values()))
            self.assertLessEqual(len(strings), 1024)
            self.assertFalse(required.difference(strings), tag)
            for sid in (title, main_title):
                self.assertEqual(strings[sid], spec['title'], tag)
                self.assertNotIn(sid, loc['resources'][lang], 'switching languages must not rename an app')
            self.assertIn(GERMAN['Settings'] if lang == 'de' else 'Settings', strings.values())
            for sid, value in loc['resources'][lang].items():
                self.assertEqual(strings[sid], value)


if __name__ == '__main__':
    unittest.main(verbosity=2)
