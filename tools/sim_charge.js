#!/usr/bin/env node
'use strict';
/**
 * sim_charge.js - Charge Curve's real recorder (apps/i4ev_charge/main.js, engine()) against a simulated i4: a battery
 * unit that answers E561 / E54D / E5CE / E5C7 / DDC0 over a fake diagnostic link, the vehicle state and the speed
 * over fake SOME/IP. Time runs WARP times faster, so a scenario of 20 minutes takes a minute.
 *
 *   node tools/sim_charge.js              every scenario
 *   node tools/sim_charge.js left         one: left | ac | dc
 *
 *   left  the car says "locked and left" (state 3) all along, as it may with someone in it: parked, screen closed,
 *         reads stop after the 10 min grace; the screen up at 12 min: read every few seconds again; at 13 min an AC
 *         charge of 11 kW with the battery current counted the other way round than app.json says: the direction is
 *         learned from the charge level and the charge found (before 0.4.1: no reads at all, nothing found)
 *   ac    in the car, the current as app.json says, the screen up: an AC charge found within seconds
 *   dc    in the car, the screen closed (a read every 20 s): a DC charge of 540 A, over the 327 A that E561's last
 *         two bytes hold, measured at 200 kW
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCENARIOS = ['left', 'ac', 'dc'];

if (process.argv[2] !== '--child') {
    // each scenario in a process of its own (the clock is sped up for the whole process); the app staged as the build
    // lays it out: lib/ and the app's main.js side by side, the kit in kit/
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'i4ev-sim-'));
    const copy = (a, b) => {
        fs.mkdirSync(b, { recursive: true });
        fs.readdirSync(a).forEach((f) => { const s = path.join(a, f), d = path.join(b, f); if (fs.statSync(s).isDirectory()) copy(s, d); else fs.copyFileSync(s, d); });
    };
    copy(path.join(ROOT, 'kit', 'runtime'), path.join(stage, 'kit'));
    fs.readdirSync(path.join(ROOT, 'lib')).forEach((f) => fs.copyFileSync(path.join(ROOT, 'lib', f), path.join(stage, f)));
    ['main.js', 'app.json'].forEach((f) => fs.copyFileSync(path.join(ROOT, 'apps', 'i4ev_charge', f), path.join(stage, f)));
    const list = process.argv[2] ? [process.argv[2]] : SCENARIOS;
    let failed = 0;
    list.forEach((s) => {
        console.log('===== ' + s);
        const r = spawnSync(process.execPath, [__filename, '--child', stage, s], { stdio: 'inherit' });
        if (r.status !== 0) failed++;
    });
    fs.rmSync(stage, { recursive: true, force: true });
    console.log(failed ? failed + ' scenario(s) FAILED' : 'every scenario ok');
    process.exit(failed ? 1 : 0);
}

/* ---------------- one scenario (child process) ---------------- */
const WARP = 20;
const realNow = Date.now.bind(Date), T0 = realNow();
Date.now = () => T0 + (realNow() - T0) * WARP;
const realST = global.setTimeout, realSI = global.setInterval;
global.setTimeout = (fn, ms, ...a) => realST(fn, Math.max(0, (ms || 0) / WARP), ...a);
global.setInterval = (fn, ms, ...a) => realSI(fn, Math.max(1, (ms || 0) / WARP), ...a);
const simMin = () => (Date.now() - T0) / 60000;

const stage = process.argv[3], scenario = process.argv[4];
let impl = null;
require.cache[path.join(stage, 'kit', 'mgu.js')] = { id: 'mgu', filename: 'mgu', loaded: true, exports: { run: (x) => { impl = x; } } };

// ---- the car: one battery, what goes in and out of it moves its charge level ----
const V = 370, CAP = 80.7, INVERTED = scenario === 'left';
let iIn = -1.35;                                // A into the battery: parked, ~0.5 kW out
let soc = 40, socT = Date.now();
const stepSoc = () => { const t = Date.now(); soc += V * iIn / 1000 * (t - socT) / 3600000 / CAP * 100; socT = t; };
const be = (v, n) => { const o = []; let x = v < 0 ? v + Math.pow(2, 8 * n) : v; for (let i = 0; i < n; i++) { o.unshift(x & 0xFF); x = Math.floor(x / 256); } return o; };
const reads = [];
function answer(ecu, did) {
    stepSoc();
    if (ecu !== 7) return null;
    if (did === 'E561') return be(Math.round((INVERTED ? -iIn : iIn) * 100), 4);
    if (did === 'E54D') return be(V * 100, 2);
    if (did === 'E5CE') {
        const raw = Math.round((soc + 3) * 100); // simulate an internal percentage above the displayed charge
        return be(raw, 2).concat(be(raw - 20, 2), be(raw + 20, 2));
    }
    if (did === 'E5C7') return be(Math.round((soc / 100 * CAP + 50) * 100), 2).concat(be(Math.round((CAP + 50) * 100), 2));
    if (did === 'DDC0') return be(1850, 2).concat(be(2210, 2), be(2000, 2));
    return null;
}
const subs = {};
let onResp = null;
const signals = {
    proxy: async () => ({}),
    on: async (p, name, fn) => { onResp = fn; },
    onAvailable: async (p, fn) => fn(true),
    call: async (p, method, a) => {
        const did = (a.udsData[0] << 8 | a.udsData[1]).toString(16).toUpperCase().padStart(4, '0');
        reads.push([simMin(), did]);
        const b = answer(a.targetAddress, did);
        const uds = b ? [0x62, a.udsData[0], a.udsData[1]].concat(b) : [0x7F, 0x22, 0x31];
        realST(() => onResp({ udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, a.targetAddress, 0, 0].concat(uds)), errorCode: 'NO_ERROR' }), 3);
        return { TasuErrorEnum: 'NO_ERROR' };
    },
    watch: async (iface, inst, handlers) => { subs[iface] = handlers; return { iface, available: true, error: null, shutdown: () => Promise.resolve() }; },
};
const feed = (cond) => {
    const c = subs['de.bmw.infrastructure.VehicleCondition'], s = subs['de.bmw.infotainment.vehicle.Vehicle2'];
    if (c && c.VehicleCondition) c.VehicleCondition({ statusConditionVehicle: cond });
    if (s && s.statusCarSpeed2) s.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
};

// ---- the app's recorder, as the kit starts it (app.json autostart) ----
const spec = JSON.parse(fs.readFileSync(path.join(stage, 'app.json'), 'utf8'));
const values = {};
(spec.settings || []).forEach((s) => { if (s.key) values[s.key] = s.default; });
const logs = [];
const log = { info: (m) => logs.push([simMin(), m]), warn: (m) => logs.push([simMin(), '! ' + m]), error: (m) => logs.push([simMin(), '!! ' + m]), debug() {} };
require(path.join(stage, 'main.js'));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'i4ev-sim-data-'));
const eng = impl.background({ log, settings: { get: (k) => values[k], onChange() {} }, spec, signals, dataDir });

const fails = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) fails.push(what); };
const at = (min) => new Promise((res) => { const w = () => (simMin() >= min ? res() : realST(w, 5)); w(); });
const until = async (min, fn) => { while (simMin() < min) { if (fn()) return simMin(); await at(simMin() + 0.05); } return null; };
// the screen up: the UI draws twice a second (engine.drawn), the kit's word on it not even needed
const show = () => realSI(() => eng.drawn(), 500 / WARP);

const run = {
    async left() {
        await at(0.05); feed('STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG');
        await at(9.5);
        const before = reads.filter((r) => r[0] > 0.1).length;
        check(before > 0, 'parked, "left", screen closed: reads within the 10 min grace (' + before + ')');
        await at(12);
        const late = reads.filter((r) => r[0] > 10.6 && r[0] < 12).length;
        check(late === 0, 'left for longer than 10 min, screen closed: no reads, the car can sleep (' + late + ')');
        const drawer = show(), v0 = eng.view();
        await at(12.5);
        const n = reads.filter((r) => r[0] >= 12 && r[0] < 12.5 && r[1] === 'E5C7').length;
        check(n >= 8, 'screen up, the car still "left": the charge level read every few seconds (' + n + ' in 30 s)');
        const v1 = eng.view();
        check(v1.readT > (v0.readT || 0) && Date.now() - v1.readT < 5000, 'values fresh while the screen is up');
        await at(13);
        iIn = 11000 / V;
        const found = await until(22, () => eng.view().open);
        await at(22);
        const v2 = eng.view(), learned = logs.find((l) => /learned from the charge level/.test(l[1]));
        check(!!learned, 'current direction learned from the charge level' + (learned ? ' at ' + learned[0].toFixed(1) + ' min' : ''));
        check(found !== null && found < 16, 'AC charge found' + (found ? ' at ' + found.toFixed(1) + ' min (charging from 13.0)' : ''));
        check(v2.open && Math.abs(v2.now.kwIn - 11) < 0.3, 'kW into the battery: ' + (v2.now.kwIn || 0).toFixed(2));
        check(Math.abs(v2.now.soc - soc) < 0.05, 'charge level live: ' + v2.now.soc.toFixed(2) + ' (the car: ' + soc.toFixed(2) + ')');
        check(eng.hv.powerSign() === 1 && eng.st.sign === 1, 'direction kept in the app\'s state: ' + eng.st.sign);
        clearInterval(drawer);
    },
    async ac() {
        await at(0.05); feed('WOHNEN');
        const drawer = show();
        await at(2);
        iIn = 11000 / V;
        const found = await until(4, () => eng.view().open);
        check(found !== null && found < 2.3, 'AC charge found within seconds' + (found ? ': ' + ((found - 2) * 60).toFixed(0) + ' s' : ''));
        await at(4);
        const v = eng.view();
        check(Math.abs(v.now.kwIn - 11) < 0.3, 'kW into the battery: ' + v.now.kwIn.toFixed(2));
        check(v.now.socSource === 'energy' && Math.abs(v.now.soc - soc) < 0.05, 'AC: usable charge despite higher BMS percentage');
        check(!reads.some((r) => r[1] === 'E5CE'), 'no redundant BMS reads on the live screen');
        check(eng.hv.powerSign() === -1, 'direction as app.json says (' + eng.hv.powerSign() + ')');
        clearInterval(drawer);
    },
    async dc() {
        await at(0.05); feed('WOHNEN');
        await at(2);
        iIn = 200000 / V;                                       // 540 A
        const found = await until(5, () => eng.view().open);
        check(found !== null && found < 3, 'DC charge found with the screen closed' + (found ? ', after ' + ((found - 2) * 60).toFixed(0) + ' s' : ''));
        await at(5);
        const v = eng.view(), o = v.open;
        check(Math.abs(v.now.kwIn - 200) < 1, 'kW into the battery over 327 A: ' + v.now.kwIn.toFixed(1));
        check(o && o.dc && o.peak > 199, 'a DC charge, peak ' + (o ? o.peak.toFixed(1) : '--') + ' kW');
        check(o && o.points.length && Math.abs(o.soc1 - soc) < 1, 'DC: usable charge recorded in the background');
        check(!eng.hv.amp16, 'E561 read as one 32-bit value');
    },
};

(async () => {
    if (!run[scenario]) { console.error('unknown scenario: ' + scenario + ' (' + SCENARIOS.join(', ') + ')'); process.exit(2); }
    await run[scenario]();
    eng.stop();
    const said = logs.filter((l) => !/^signal |TASU proxy/.test(l[1]));
    if (said.length) console.log(said.map((l) => '      ' + l[0].toFixed(2).padStart(5) + ' min  ' + l[1]).join('\n'));
    fs.rmSync(dataDir, { recursive: true, force: true });
    process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
