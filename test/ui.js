'use strict';
/**
 * Offline interaction checks. Use the built German app, the kit's head-unit stub and its real
 * touch/rotary dispatch. Only the background recorder and the phone link are replaced.
 *
 *   node test/ui.js                 build the previews and test them
 *   node test/ui.js --built         use an existing preview build (also works on Node 8.16)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
const { headUnit } = require('../kit/tools/hu-stub');

const now = Date.now();
function charge(i) {
    return { id: 'c' + i, kind: 'AC', t0: now - (20 - i) * 86400000, t1: now - (20 - i) * 86400000 + 7200000,
        soc0: 18, soc1: 44, temp0: 10, temp1: 20, tmax: 21, peak: 11, avg: 10, kwh: 20, points: [[0, 18, 9, 10], [120, 44, 11, 20]] };
}
function view(name, dir) {
    const v = { st: {}, link: true, readT: now, demo: false, speed: 80 };
    if (name === 'charge') {
        v.st.sessions = Array.from({ length: 14 }, (_, i) => charge(i));
        v.open = charge(15);
        v.now = { t: now, kwIn: 11, soc: 70, socT: now, socSource: 'energy', bms: 73, energy: { stored: 56.49, cap: 80.70 }, temp: { min: 20, max: 24 } };
        v.open.socSource = 'energy';
    } else if (name === 'precond') {
        v.cells = { min: 18, max: 22 };
        v.soc = 22;
        v.rate = 0.4;
        v.hist = [[now - 3600000, 10, 11, 6], [now, 18, 22, 7]];
    } else {
        v.st.trips = Array.from({ length: 17 }, (_, i) => ({ id: i, t0: now - (18 - i) * 3600000,
            t1: now - (18 - i) * 3600000 + 1200000, km: i + 1, cons: 19 + i / 5, out: 5, in: 1, kwh: 4, v: 50, stops: 10 }));
        if (name === 'regen') {
            v.kw = -14;
            v.st.total = { out: 75, in: 10, km: 320 };
            v.st.events = Array.from({ length: 300 }, (_, i) => ({ t: now - i * 60000, v0: 100, v1: 40, decel: 1.1, kwh: 0.05, eff: null, peak: 50 }));
        } else {
            const { Coach } = require(path.join(dir, 'ev_coach'));
            const coach = new Coach(v.st);
            const slices = [0.2, 0.3, 0.2, 0.2, 0.1, -0.07].map((kwh) => ({ kwh, km: 1, h: 1 / 70, mode: 'eco', amb: 10 }));
            slices.forEach((s) => coach.slice(s));
            v.r = { coach, trips: { open: { km: 6, kwh: 0.93 } }, slices };
            v.e = 40;
            v.kw = 16;
        }
    }
    return v;
}

async function start(name) {
    const stage = path.join(root, 'dist', 'i4ev_' + name), dir = path.join(stage, 'source', 'javascript');
    const dataDir = path.join(root, 'preview', 'ui-test-' + name);
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir);
    const v = view(name, dir), errors = [], labels = {};
    let reads = 0, pairs = 0, scans = 0, visible = null, words = [], boxes = [], overview = false;
    const engine = {
        ok: true, live: { raw: { a: 12, b: 'long '.repeat(100) } }, view: () => v, setVisible() {},
        drawn(onOverview) { overview = onOverview; },
        readNow() { reads++; }, pin(id) { v.st.pinned = v.st.pinned === id ? null : id; },
        link: { status: () => ({ configured: true, sent: 0, uplink: 'online', relayHost: 'example.invalid' }),
            pairUrl() { scans++; return 'https://example.invalid/test'; } },
        liveRekey() { pairs++; },
    };
    // Simulate an existing head unit, including an older settings file without the kit's theme marker.
    fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ theme: 'amber', diagPage: true, sample: 2 }));
    const hu = headUnit(stage, { dataDir, image: async () => {},
        log: { info() {}, debug() {}, error: (e) => errors.push(e), warn: (e) => errors.push(e) } });
    const display = hu.display, settings = hu.settings;
    assert.strictEqual(settings.get('theme'), 'amber');
    assert.strictEqual(settings.get('sample'), 2);
    assert.strictEqual(settings.item('theme').default, 'edrive');
    hu.ctx.background = engine;
    hu.ui.text = async (id, label) => { labels[id] = label; };
    hu.ui.onVisible = (fn) => { visible = fn; };
    const canvas = hu.ctx.canvas;
    hu.ctx.canvas = (w, h) => {
        words = []; boxes = [];
        const cv = canvas(w, h);
        if (!cv.traced) {
            const draw = cv.text.bind(cv);
            cv.text = function (s, x, y, size, c, opts) {
                const text = String(s), width = draw(s, x, y, size, c, opts);
                words.push(text);
                // Use the renderer's actual font width and the body of the letters around the baseline.
                const left = x - (opts && opts.align === 'right' ? width : opts && opts.align === 'center' ? width / 2 : 0);
                if (text.trim()) boxes.push({ text, left, right: left + width, top: y - 0.71 * size, bottom: y + 0.05 * size });
                return width;
            };
            cv.traced = true;
        }
        return cv;
    };
    const load = Module._load;
    try { hu.start(); } finally { Module._load = load; }
    await new Promise((resolve) => setImmediate(resolve));
    const render = async () => {
        await hu.loopFn();
        assert.deepStrictEqual(errors, []);
        assert(!words.some((w) => /NaN|undefined|Infinity/.test(w)), words.join(' '));
    };
    await render();
    const tap = async (r) => {
        assert(r, 'missing touch target');
        [1, 3].forEach((phase) => display._touch(phase, r.x + r.w / 2, r.y + r.h / 2));
        await render();
    };
    const tab = async (i) => {
        await tap(display.tabs.find((b) => b.i === i));
        assert.strictEqual(display.tabInfo.sel, i, 'touch tab ' + i);
    };
    const target = (key) => tap(display.pageTargets.find((t) => t.key === key));
    const has = (s) => words.indexOf(s) >= 0;
    const button = async (id) => { await hu.handlers[id](); await render(); };
    const check = () => {
        const p = display.place;
        boxes.forEach((a, i) => {
            assert(a.left * p.scale + p.ox >= 0 && a.right * p.scale + p.ox <= p.w &&
                a.top * p.scale + p.oy >= display.headH() - 2 && a.bottom * p.scale + p.oy <= p.h, 'text outside page ' + a.text);
            boxes.slice(i + 1).forEach((b) => {
                const dx = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                const dy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                assert(dx <= 1 || dy <= 2, 'overlapping text ' + a.text + ' / ' + b.text);
            });
        });
        const targets = display.pageTargets;
        assert.strictEqual(new Set(targets.map((t) => t.key)).size, targets.length, 'unique target keys');
        targets.forEach((a, i) => {
            assert(a.w >= 100 && a.h >= 54 && a.y >= 44 && a.y + a.h <= 520 + (display.place.extra || 0), 'target size ' + a.key);
            const x = a.x * display.place.scale + display.place.ox;
            assert(x >= 0 && x + a.w * display.place.scale <= display.place.w, 'target outside screen ' + a.key);
            targets.slice(i + 1).forEach((b) => assert(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y,
                'overlapping targets ' + a.key + ', ' + b.key));
        });
    };
    assert(display.own(), 'full-screen renderer');
    const count = name === 'precond' ? 4 : 5;
    assert.strictEqual(display.tabs.length, count + 1, 'all tabs including settings');
    if (display.gpu.screen.w === 2880) {
        settings.set('layout', 'standard');
        await render();
        assert(display.own() && !display.buttons().length, 'no duplicate bar if standard was saved on iDrive 7');
    }
    const { listSheet } = require(path.join(dir, 'kit', 'sheet'));
    const sheet = listSheet(settings);
    sheet.settings = true;
    assert(display.openSheet(sheet));
    if (name === 'coach') {
        await render();
        assert.strictEqual(overview, false, 'no power polling behind settings');
    }
    const choose = (label) => {
        const index = sheet.rows().findIndex((r) => r.label === label);
        assert(index >= 0, 'missing setting ' + label);
        sheet.move(index - (sheet.open ? sheet.sub : sheet.focus));
        sheet.press();
        display._paintSheet();
    };
    choose('Anzeige und Einheiten');
    choose('Farbschema');
    choose('eDrive Blau');
    assert.strictEqual(settings.get('theme'), 'edrive');
    sheet.back();
    choose('Diagnose und Demo');
    choose('Diagnoseseite anzeigen');
    assert.strictEqual(settings.get('diagPage'), false);
    choose('Diagnoseseite anzeigen');
    display.closeSheet();
    for (const item of settings.item('theme').options) {
        settings.set('theme', item[0]);
        for (let i = 0; i < count; i++) { await tab(i); check(); }
    }
    settings.set('theme', 'edrive');
    assert(display.pageScroll, 'diagnostic list');
    await target('next');
    assert(has('Zuletzt gelesen'));
    if (name === 'charge') {
        assert.strictEqual(overview, true, 'read both charge levels only in Diagnostics');
        assert(has('Ladestand jetzt') && has('70,00 %  ·  56,49 von 80,70 kWh  ·  BMS 73,00 %'));
        check();
    }
    await target('prev');
    settings.set('diagPage', false);
    await render();
    assert.strictEqual(display.tabInfo.sel, 0);
    await button('BTN_PREV');
    assert.strictEqual(display.tabInfo.sel, count - 2);
    await button('BTN_PAGE');
    assert.strictEqual(display.tabInfo.sel, 0);
    v.readT = now - 90000;
    await render();
    if (name === 'coach') {
        assert.strictEqual(display.tabInfo.badges[0].text, 'Akkuenergie fehlt');
        assert(has('20,0') && !has('274 km') && !has('40,0 kWh'), 'live consumption without stale range or energy');
        v.kw = null;
        await render();
        assert.strictEqual(display.tabInfo.badges[0].text, 'Daten veraltet');
        v.link = false;
        await render();
        assert.strictEqual(display.tabInfo.badges[0].text, 'Keine Diagnose');
        assert(!has('274 km') && has('Keine Messung'));
        v.link = true; v.kw = 16;
    } else assert.strictEqual(display.tabInfo.badges[0].text, 'Daten veraltet');
    v.demo = true;
    await render();
    assert.strictEqual(display.tabInfo.badges[0].text, 'DEMO-DATEN');
    v.demo = false; v.readT = now;

    if (name !== 'precond') {
        const page = name === 'charge' ? 2 : 3;
        await tab(page);
        const bar = () => display.pageScroll.bar.y;
        const top = bar();
        // A drag starting on a row must not activate it. Test rotary dispatch when forwarded by the renderer too.
        display._touch(1, 500, 360);
        display._touch(2, 500, 355);
        display._touch(2, 500, 284);
        display._touch(3, 500, 284);
        await render();
        assert.strictEqual(display.tabInfo.sel, page);
        const afterDrag = bar();
        assert(afterDrag > top);
        const rotate = (k) => display._ccu({ frontRotaryEncoderOperation: k, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 0 });
        display.focusKey = 'scroll';
        rotate(0); rotate(1);
        await render();
        assert(bar() > afterDrag);
        await target('prev');
        assert.strictEqual(bar(), top);
        await target('next');
        await target('next');
        assert(!display.pageTargets.some((b) => b.key === 'next'), 'end of list');
        if (name === 'charge') {
            await target('row-c0');
            assert.strictEqual(display.tabInfo.sel, 1);
            v.st.sessions.push(charge(16));
            await render();
            assert(has('15 von 15'), 'selected id survives new charge');
            await target('pin'); assert.strictEqual(v.st.pinned, 'c0');
            await target('pin'); assert.strictEqual(v.st.pinned, null);
            await target('newer'); assert(has('14 von 15'));
            await tab(2);
            assert(display.pageTargets.some((b) => b.key === 'row-c1'));
        }
    }

    await tab(0);
    if (name === 'charge') {
        assert.strictEqual(overview, false);
        assert(has('AC-Ladung') && has('Prognose') && has('70,0'));
        const measured = v.now;
        v.now = { t: now, kwIn: 11, soc: 81, socT: now, socSource: 'bms' };
        await render();
        check();
        assert(has('BMS-Ladestand') && has('81,0') && words.some((s) => /^Ersatzwert/.test(s)));
        assert(has('Keine Prognose') && !has('Ziel erreicht'), 'no target crossing on a different scale');
        v.now = { t: now, kwIn: 11, soc: null };
        await render();
        check();
        assert(has('Ladestand fehlt') && has('--') && !has('44,0'), 'do not reuse the previous session value');
        assert(has('Keine Prognose') && !has('Prognose'));
        v.now = measured;
        v.now.kwIn = 0;
        await render();
        assert(!has('Prognose'));
        v.open = null;
        await render();
        assert(has('70,0') && has('Lädt nicht'), 'same charge level when parked');
        await target('last');
        assert(has('1 von 15'));
        settings.set('live', true);
        await tab(3);
        check();
        assert.strictEqual(scans, 0, 'no automatic QR');
        await target('code');
        assert(scans > 0);
        const shown = scans;
        const clock = Date.now;
        try {
            Date.now = () => clock() + 61000;
            await render();
            assert(has('QR-Code anzeigen') && scans === shown, 'code expires after one minute');
        } finally { Date.now = clock; }
        await target('code');
        const shownAgain = scans;
        visible('MAIN', false); visible('MAIN', true);
        await render();
        assert.strictEqual(scans, shownAgain, 'code hidden after leaving');
        await target('rekey');
        assert.strictEqual(pairs, 0);
        await tab(1); await tab(3);
        await target('rekey');
        assert.strictEqual(pairs, 0, 'confirmation cleared on page change');
        await target('rekey');
        assert.strictEqual(pairs, 1);
    } else if (name === 'precond') {
        await target('read');
        assert.strictEqual(reads, 1);
        v.cells.min = 48;
        v.soc = 97;
        await render();
        assert(has('Heiß') && has('Ziel erreicht'));
        v.rate = null;
        await tab(1);
        assert(has('Prognose nach ca. 3 min Temperaturmessung'));
    } else if (name === 'regen') {
        assert(has('Rekuperation') && !has('bergab'));
        v.speed = 0;
        await render();
        assert(has('Aufnahme') && !has('Rekuperation'));
        settings.set('distUnit', 'mi');
        await target('events');
        assert(has('62 auf 25'));
        for (let i = 0; i < 49; i++) await button('BTN_ACT');
        assert(has('295–300 von 300'));
        await button('BTN_ACT');
        assert(has('1–6 von 300'));
    } else {
        assert.strictEqual(overview, true);
        assert(has('Live-Verbrauch') && has('20,0') && has('Letzte 5 km') && has('14,6'));
        const range = '274 km';
        assert(has(range));
        v.kw = -8;
        await render(); check();
        assert(has('-10,0') && has('Rekuperation') && has(range), 'braking leaves the range estimate alone');
        v.speed = 0;
        await render(); check();
        assert(has('Live-Leistung') && has('kW') && has('Im Stand') && !has('Rekuperation'));
        v.speed = null;
        await render();
        assert(has('Tempo fehlt') && has('-8,0'));
        v.speed = 80; v.kw = null;
        await render(); check();
        assert(has('Keine Messung') && has('14,6') && !has('-8,0'));
        v.kw = 16;
        await target('window-10');
        assert.strictEqual(settings.get('window'), 10);
        assert(has('Seit Start') && has('15,5') && has('20,0'));
        await button('BTN_ACT');
        assert.strictEqual(settings.get('window'), 2);
        assert(has('Letzte 2 km') && has('1,5') && has('20,0'));
        settings.set('distUnit', 'mi');
        settings.set('tempUnit', 'f');
        assert.strictEqual(settings.display('window'), '1,2 mi');
        await render(); check();
        assert(has('3,11') && has('mi/kWh'));
        await tab(1); assert(has('Verbrauch nach Tempo (mph)'));
        assert.strictEqual(overview, false);
        await tab(2); assert(has('Außentemperatur (°F)'));
        v.speed = 0; v.kw = 1.2;
        v.r.trips.open = null;
        await tab(0);
        check();
        assert(has('Letzte Fahrt') && !has('Reichweite ca.'));
        assert.strictEqual(display.tabInfo.badges[0].text, 'Live 1,2 kW');
        await target('drives');
        assert(has('1–6 von 17'));
        v.st.trips = [];
        await tab(0);
        assert(has('Keine laufende Fahrt'));
    }

    // A renderer without touch uses the native HMI commands (also iDrive 7's standard layout).
    display.gpu.touch = false;
    display._place();
    if (display.gpu.screen.w === 1920) settings.set('layout', 'standard');
    await button('BTN_PAGE');
    assert(!display.own());
    assert.strictEqual(display.pageTargets.length, 0);
    assert(labels.BTN_ACT);
    assert(display.buttons().some((b) => b.id === 'BTN_ACT'));
    await button('BTN_ACT');
    console.log('ok  ', name, process.env.MGU_RENDERD_SCREEN);
}

async function main() {
    if (process.argv.indexOf('--built') < 0) execFileSync('python3', ['tools/build.py', '--preview-only'], { cwd: root });
    const output = path.join(root, 'preview');
    if (!fs.existsSync(output)) fs.mkdirSync(output);
    process.env.MGU_RENDERD_FILE = '/dev/null';
    process.env.MGU_RENDERD_SCREEN = process.env.MGU_RENDERD_SCREEN || '2880x960';
    for (const name of ['charge', 'precond', 'regen', 'coach']) await start(name);
}
// Display and renderer keep timers alive on purpose.
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
