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
HMI = ['ID7', 'ID8']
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
        self.assertEqual(len(folders()), 4)
        self.assertTrue(APPS['uninstallable'])
        self.assertFalse(BUILD.get('network'))
        self.assertNotIn(BUILD['sdk'], BUILD['shared'])
        for path in BUILD['shared']:
            self.assertNotIn(path, ('ios', 'lib', 'relay', 'tools'))
            self.assertNotRegex(path.encode(), FORBIDDEN)
        for folder in folders():
            spec = json.loads((folder / APPS['manifest']).read_text(encoding='utf-8'))
            self.assertEqual(folder.name, spec['id'])
            self.assertRegex(spec['id'], r'^i4ev_[a-z0-9_]+$')
            self.assertRegex(spec['version'], r'^\d+\.\d+\.\d+$')
            self.assertEqual(spec['mguHmi'], HMI)
            self.assertEqual(spec['texts']['de']['title'], GERMAN[spec['title']])
            self.assertTrue(spec['description'] and spec['texts']['de']['description'])
            self.assertFalse(spec.get('assets') or spec.get('internet'))
            self.assertNotIn('live', spec['config'])
            for item in spec['settings']:
                self.assertIn(item['label'], GERMAN)
                if item.get('group'):
                    self.assertIn(item['group'], GERMAN)
            icon = (folder / APPS['icon']).read_bytes()
            self.assertLessEqual(len(icon), 128 * 1024)
            self.assertEqual(icon[:8], b'\x89PNG\r\n\x1a\n')
            self.assertEqual(struct.unpack('>II', icon[16:24]), (140, 140))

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
                        self.assert_package(archive, spec)

    def assert_package(self, archive, spec):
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
        self.assertEqual([x['hmi'][0] for x in rhmi['uiDescriptions']], HMI)
        title = rhmi['entryPoints'][0]['textId']
        loc = read('javascript/kit/locale.json')
        self.assertEqual(loc['strings'], GERMAN)
        self.assertEqual(loc['language'], 'en')
        for tag in ('de_DE', 'en_GB', 'en_US', 'fr_FR'):
            lang = 'de' if tag == 'de_DE' else 'en'
            strings = read('rhmiData/variantGroups/Common/texts/' + tag + '.json')
            self.assertLessEqual(len(strings), 1024)
            self.assertEqual(strings[title], spec['texts']['de']['title'] if lang == 'de' else spec['title'])
            self.assertIn(GERMAN['Settings'] if lang == 'de' else 'Settings', strings.values())
            for sid, value in loc['resources'][lang].items():
                self.assertEqual(strings[sid], value)
            for entry in rhmi['uiDescriptions']:
                ui = read('rhmiData/' + entry['uiDescriptionFilePath'].removeprefix('./'))
                ids = re.findall(r'"value": "(SID_[A-Z0-9_]+)"', json.dumps(ui))
                self.assertTrue(ids)
                self.assertFalse(set(ids).difference(strings))


if __name__ == '__main__':
    unittest.main(verbosity=2)
