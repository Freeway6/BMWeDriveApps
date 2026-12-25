'use strict';
/**
 * Efficiency Coach - what this car really uses, and what changes it.
 *
 *   - consumption from the battery's own energy (lib/ev_hv.js: E5C7 stored kWh, else charge level x usable kWh)
 *     read every 10 s while driving, against the distance from the speed signal: net, so recuperation is in it,
 *     and so are the climate and everything else the battery feeds - what the range really depends on.
 *   - now: live consumption from pack power and speed, alongside the last few km against what the car usually
 *     takes at the same speeds (lib/ev_coach.js: learned from every drive by speed band), the range at that rate.
 *   - what changes it: consumption per speed band, outside temperature band, driving mode, climate on or off.
 *   - drives: each with its consumption and how it compares with the usual at its speeds.
 *
 * Read by itself while the car is driven (app.json autostart). Only read power while the overview is showing.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { tr } = require('./ev_i18n');
const { Hv } = require('./ev_hv');
const { watchCar, MODE_LABEL } = require('./ev_signals');
const C = require('./ev_core');
const { TripClock } = require('./ev_trip');
const { Coach, lastKm, liveConsumption, SPEED_EDGES, TEMP_EDGES, MIN_KM, MIN_V, CHUNK_KM, CHUNK_H } = require('./ev_coach');
const { DemoDrive } = require('./ev_demo');
const { BATTERIES } = require('./ev_model');
const U = require('./ev_ui');

const { isNum } = C;
const W = 1600, H = 520;
const MAX_SLICES = 720;          // the drive going on (about 2 hours of 10 s readings)
const POWER_MS = 1000, VOLT_MS = 3000, FRESH_MS = 3000;
const NAMES = { coach: 'Now', speed: 'Speed', cond: 'Conditions', trips: 'Trips', diag: 'Diagnostics' };

function recorder(st, opts) {
    const coach = new Coach(st);
    const slices = [];
    let prev = null;
    const trips = new TripClock(st, {
        make: () => ({ kwh: 0, cmpKwh: 0, expKwh: 0, amb: opts.ambient(), modes: {} }),
        onOpen: () => { slices.length = 0; prev = null; },
        summary: (o) => ({ id: o.id, t0: o.t0, t1: o.t1, km: Math.round(o.km * 100) / 100, kwh: Math.round(o.kwh * 1000) / 1000,
            cons: o.km > 0.5 ? Math.round(o.kwh / o.km * 1000) / 10 : null, v: o.movingMs > 0 ? Math.round(o.km / (o.movingMs / 3600000)) : null,
            amb: isNum(o.amb) ? Math.round(o.amb) : null, mode: Object.keys(o.modes).sort((a, b) => o.modes[b] - o.modes[a])[0] || null,
            vs: o.expKwh > 0.2 ? Math.round((o.cmpKwh / o.expKwh - 1) * 1000) / 1000 : null, reason: o.reason }),
        onClose: (s) => { if (opts.onClose && s) opts.onClose(s); },
    });
    return {
        coach, trips, slices,
        speed(t, v) { trips.speed(t, v); },
        /** A reading of the energy in the battery (kWh) at t, with the conditions then. */
        energy(t, e, cond) {
            const o = trips.open;
            if (!o || !isNum(e)) { prev = null; return; }
            if (prev && t > prev.t && t - prev.t < 90000) {
                const kwh = prev.e - e, km = o.km - prev.km, h = (t - prev.t) / 3600000;
                // (more than 0.3 kWh back within a reading: not driving, the battery was charged)
                if (kwh > -0.3) {
                    const s = { t, km, kwh, h, v: km / h, amb: cond.amb, mode: cond.mode, climate: cond.climate };
                    // the drive against the usual: each piece as it goes into the bins, with what it usually takes
                    // (worked out before the piece itself is in them)
                    const pending = (coach.chunk ? [coach.chunk] : []).map((c) => ({ km: c.km + km, h: c.h + h, kwh: c.kwh + kwh }))[0] || { km, h, kwh };
                    const done = pending.km >= CHUNK_KM || pending.h >= CHUNK_H;
                    const ex = done && pending.h > 0 && pending.km / pending.h >= MIN_V ? coach.expected([pending]) : null;
                    coach.slice(s);
                    if (isNum(ex)) { o.expKwh += ex; o.cmpKwh += pending.kwh; }
                    o.kwh += kwh;
                    if (cond.mode) o.modes[cond.mode] = (o.modes[cond.mode] || 0) + km;
                    slices.push(s);
                    if (slices.length > MAX_SLICES) slices.shift();
                }
            }
            prev = { t, e, km: o.km };
        },
        check(t) { trips.check(t); },
    };
}

function engine(env) {
    const { log, settings, spec } = env;
    const fresh = () => ({ trips: [], open: null, bins: null, pick: {}, sign: null });
    const store = new C.Store(env.dataDir, 'coach.json', fresh(), log);
    const st = store.data;
    const hv = new Hv(env.signals, log, spec.config && spec.config.hv);
    hv.usePick(st.pick);
    hv.applySign(settings.get('signMode'), st.sign);
    let rec = null;
    const live = watchCar(env.signals, log, ['speed', 'env', 'cond', 'fes', 'climate'], { onSpeed: (v) => { if (rec && !demoOn()) rec.speed(Date.now(), v); } });
    rec = recorder(st, {
        ambient: () => live.ambient,
        onClose: (s) => { log.info('drive ' + G.fmt(s.km, 1) + ' km, ' + G.fmt(s.cons, 1) + ' kWh/100 km'); st.pick = hv.pick; store.save(true); },
    });
    const now = { e: null, cap: null, t: 0, power: null };
    let visible = false, drawnT = 0, stopped = false, wake = null;
    let overview = false, nextPower = 0, nextEnergy = 0;
    // the screen is up: the kit says so, or it was drawn just now (whoever looks at it is in the car: read, left or not)
    const shown = () => visible || Date.now() - drawnT < 5000;
    const wantsPower = () => overview && Date.now() - drawnT < FRESH_MS;
    const capacity = () => now.cap || BATTERIES[settings.get('battery')].usable;
    settings.onChange((k) => {
        if (k === 'signMode') hv.applySign(settings.get('signMode'), st.sign);
        if (k === 'sample' || k === 'demo') nextEnergy = 0;
        if (k === 'signMode' || k === 'demo') now.power = null;
        if (wake && (k === 'demo' || k === 'sample' || k === 'signMode')) wake();
    });

    /** kWh in the battery now: its own figure, else the charge level x usable kWh. */
    async function energy() {
        const g = await hv.group('energy');
        if (g && isNum(g.stored)) { if (isNum(g.cap)) now.cap = g.cap; return g.stored; }
        const soc = await hv.value('soc');
        return soc === null ? null : soc / 100 * capacity();
    }

    /** Pair current and speed once per reading. Never divide old power by a newer speed. */
    async function readPower() {
        const p = await hv.power(true, VOLT_MS);
        if (!p || !wantsPower() || demoOn() || p.t - hv.last.amp.t >= FRESH_MS || p.t - hv.volt.t >= 2 * VOLT_MS) {
            now.power = null;
            return;
        }
        const speed = p.t - live.speedT < FRESH_MS ? live.speed : null;
        let sign = isNum(speed) ? hv.learnSign(p, speed) : null;
        if (!hv.signFixed) {
            // Reuse the recorder's energy snapshots for the trend, without polling SOC again.
            if (!now.power || p.t - now.power.t >= FRESH_MS) hv.trendW = null;
            const cap = capacity(), soc = p.t - now.t < POWER_MS && isNum(now.e) ? now.e / cap * 100 : null;
            sign = hv.learnTrend(p, soc, cap, p.t);
        }
        if (sign) { st.sign = sign; store.save(true); }
        now.power = { kw: p.kw, speed, speedT: live.speedT, t: hv.last.amp.t, voltT: hv.volt.t };
    }
    const sleep = (ms) => new Promise((res) => { const tm = setTimeout(() => { wake = null; res(); }, ms); wake = () => { clearTimeout(tm); wake = null; res(); }; });
    async function loop() {
        await hv.init();
        while (!stopped) {
            let wait = 5000;
            const t0 = Date.now();
            try {
                rec.check(t0);
                if (demoOn()) { demoTick(); wait = 500; }
                else if (hv.available && (shown() || (!live.left() && (rec.trips.open || live.driving())))) {
                    // Serial requests, independent deadlines. Page changes never add trip samples.
                    if (t0 >= nextEnergy) {
                        nextEnergy = t0 + (settings.get('sample') || 10) * 1000;
                        const e = await energy();
                        if (isNum(e)) { now.e = e; now.t = Date.now(); rec.energy(now.t, e, { amb: live.ambient, mode: live.mode, climate: live.climate }); }
                        if (rec.trips.open) store.save(false, 120000);
                    }
                    if (!stopped && !demoOn() && wantsPower() && Date.now() >= nextPower) {
                        nextPower = Date.now() + POWER_MS;
                        await readPower();
                    }
                    wait = (wantsPower() ? Math.min(nextPower, nextEnergy) : nextEnergy) - Date.now();
                }
            } catch (e) { log.warn('read: ' + (e && e.message || e)); }
            if (!stopped) await sleep(Math.max(200, wait));
        }
    }

    /* ---------- demo: drives in all seasons, then one going on ---------- */
    let demo = null;
    const demoOn = () => settings.get('demo') === 'on' || (settings.get('demo') === 'auto' && !hv.available && !now.t);
    function demoTick() {
        const t = Date.now();
        if (!demo) {
            const dst = fresh();
            let amb = 10;
            const r = recorder(dst, { ambient: () => amb });
            let tt = t - 40 * 86400000;
            [-3, 4, 9, 14, 19, 24, 31, 6, 12, 2].forEach((a, k) => {
                amb = a;
                const d = new DemoDrive(20 + k, { ambient: a, soc0: 80 });
                for (let i = 0; i < 2400; i++) {
                    const s = d.step(1);
                    r.speed(tt, s.speed);
                    if (i % 10 === 0) r.energy(tt, d.stored, { amb: a, mode: s.mode, climate: a < 16 || a > 24 });
                    tt += 1000;
                }
                for (let i = 0; i < 400; i++) { r.speed(tt, 0); tt += 1000; }
                r.check(tt);
                tt += 3.5 * 86400000;
            });
            amb = 8;
            const d = new DemoDrive(7, { ambient: 8 });
            tt = t - 15 * 60000;
            for (let i = 0; i < 15 * 60 * 2; i++) {
                const s = d.step(0.5);
                r.speed(tt, s.speed);
                if (i % 20 === 0) r.energy(tt, d.stored, { amb: 8, mode: s.mode, climate: true });
                tt += 500;
            }
            demo = { st: dst, r, d, lastE: tt };
        }
        const s = demo.d.step(0.5);
        demo.r.speed(t, s.speed);
        if (t - demo.lastE >= 10000) { demo.lastE = t; demo.r.energy(t, demo.d.stored, { amb: 8, mode: s.mode, climate: true }); }
        demo.now = { e: demo.d.stored, speed: s.speed, kw: s.kw, mode: s.mode };
    }

    loop();
    return {
        ok: true, hv, live,
        setVisible(v) {
            visible = v;
            if (!v) { overview = false; drawnT = 0; now.power = null; }
            if (v && wake) wake();
        },
        /** A frame was drawn: the screen is up (also when the kit has not said so); after a pause, read now. */
        drawn(onOverview) {
            const resume = !shown() || (onOverview && !wantsPower());
            drawnT = Date.now();
            overview = onOverview;
            if (!overview) now.power = null;
            if (resume && wake) wake();
        },
        view() {
            if (demoOn()) { if (!demo) demoTick(); return Object.assign({ demo: true, st: demo.st, r: demo.r, amb: 8, link: true }, demo.now); }
            const t = Date.now(), p = now.power;
            const freshPower = hv.available && p && t - p.t < FRESH_MS && t - p.voltT < 2 * VOLT_MS;
            return { demo: false, st, r: rec, e: now.e, amb: live.ambient, mode: live.mode, link: hv.available, readT: now.t,
                kw: freshPower ? p.kw : null, speed: freshPower && t - p.speedT < FRESH_MS ? p.speed : null };
        },
        stop() { stopped = true; if (wake) wake(); if (store.dirty) store.flush(); },
    };
}

function startUi(ctx, eng) {
    const { ui, settings } = ctx;
    const F = C.fmt;
    const pages = () => ['coach', 'speed', 'cond', 'trips'].concat(settings.get('diagPage') ? ['diag'] : []);
    const pg = U.pager(ctx, pages, NAMES, () => render());
    const unit = () => settings.get('distUnit');
    const mi = () => unit() === 'mi';
    const speedUnit = () => mi() ? 'mph' : 'km/h';
    const D = (km) => C.dist(km, unit());
    const dist = (km, d) => U.num(D(km), d, unit());
    const cU = () => C.consUnit(unit());
    const CO = (k) => C.cons(k, unit());
    const fmtC = (k) => F(CO(k), mi() ? 2 : 1);
    const tU = () => settings.get('tempUnit') === 'f' ? '°F' : '°C';
    const T = (c) => C.temp(c, settings.get('tempUnit'));
    const fmtT = (c) => U.num(T(c), 0, tU());
    const mode = (m) => MODE_LABEL[m] ? tr(MODE_LABEL[m]) : m || '--';
    if (ui.onVisible) ui.onVisible((name, on) => { if (name === 'MAIN') eng.setVisible(on); });
    if (ui.isVisible && ui.isVisible('MAIN')) eng.setVisible(true);
    const vsText = (x) => !isNum(x) ? tr('Learning your baseline') : Math.abs(x) < 0.03 ? tr('As usual')
        : tr(x < 0 ? '{0} % less energy' : '{0} % more energy', F(Math.abs(x) * 100, 0));
    const vsColor = (t, x) => !isNum(x) ? t.dim : x <= -0.03 ? U.GO : x >= 0.08 ? t.warn : t.text;
    function comparison(cv, t, p, side, vs, status) {
        const detail = !status && isNum(vs) && Math.abs(vs) >= 0.03;
        U.text(cv, status || vsText(vs), side.x, p.y + (detail ? 119 : 139), side.w, 38, vsColor(t, vs), U.bold);
        if (detail) U.text(cv, tr('than usual at this speed'), side.x, p.y + 156, side.w, 24, t.dim);
    }

    /** Only recompute the 1 km chart when the recorder adds a reading or the unit changes. */
    let lastSlice, lastUnit, plot;
    function along(slices, coach) {
        const last = slices[slices.length - 1];
        if (plot && last === lastSlice && lastUnit === unit()) return plot;
        lastSlice = last; lastUnit = unit();
        const own = [], usual = [];
        let km = 0, wkm = 0, kwh = 0, w = [];
        slices.forEach((s) => {
            km += s.km; wkm += s.km; kwh += s.kwh; w.push(s);
            if (wkm >= 1) {
                own.push([D(km), CO(kwh / wkm * 100)]);
                const ex = coach.expected(w);
                usual.push([D(km), isNum(ex) ? CO(ex / wkm * 100) : null]);
                w = []; wkm = 0; kwh = 0;
            }
        });
        plot = { own, usual, km };
        return plot;
    }

    /** The same 2, 5 and 10 km windows as in Settings, directly on the overview. */
    function windows(cv, t, p, win) {
        const steps = settings.item('window').steps;
        const choose = (n) => { if (n !== win) settings.set('window', n); return render(); };
        pg.command('BTN_ACT', tr('Change distance'), () => choose(steps[(steps.indexOf(win) + 1) % steps.length]));
        if (!cv.own) return;
        const bw = mi() ? 118 : 105, y = p.y + 9;
        steps.forEach((n, k) => {
            const x = p.x + p.w - 18 - (steps.length - k) * (bw + 6), on = n === win;
            cv.roundRect(x, y, bw, 56, 10, on ? t.link : t.track);
            U.text(cv, dist(n, mi() ? 1 : 0), x + bw / 2, y + 37, bw - 12, 25, on ? t.bg : t.text, U.boldCenter);
            cv.target(x, y, bw, 56, () => choose(n), 'window-' + n, 10);
        });
    }

    /** After parking, the recorder still holds slices. Show completed drives using their saved summaries. */
    function drawParked(cv, t, trips) {
        const s = trips[trips.length - 1], recent = trips.slice(-5);
        const pc = U.cols(cv, [[770, 2], [758, 3]]);
        const p = U.panel(cv, t, pc[0], tr('Last trip'));
        U.heading(cv, t, p, tr('{0}', C.when(s.t0)));
        const val = CO(s.cons);
        const side = U.dial(cv, t, p, { min: Math.min(0, val || 0), max: Math.max(mi() ? 6 : 40, val || 0), origin: 0,
            value: val, text: fmtC(s.cons), unit: cU(), label: tr('Avg.'), detail: mode(s.mode), color: t.link });
        comparison(cv, t, p, side, s.vs, s.kwh < 0 ? tr('Energy gained') : null);
        U.text(cv, tr('Distance'), side.x, p.y + 202, side.w, 26, t.dim);
        U.big(cv, t, side.x, p.y + 294, side.w, F(D(s.km), 1), unit(), 97);
        U.stats(cv, t, p, [[tr('Net energy'), U.num(s.kwh, 2, 'kWh')], [tr('Duration'), C.dur(s.t1 - s.t0)],
            [tr('Avg. speed'), U.num(D(s.v), 0, speedUnit())], [tr('Outside'), fmtT(s.amb)]]);
        const q = U.panel(cv, t, pc[1], tr('Recent trips ({0})', cU()), 230);
        const open = () => { pg.seek('trips', 0); return pg.turn(3); };
        U.action(cv, t, q.x + q.w - 224, q.y + 9, 204, tr('All trips'), 'drives', open, null, 'right');
        pg.command('BTN_ACT', tr('All trips'), open);
        const items = recent.map((trip) => ({ label: C.when(trip.t0), sub: dist(trip.km, 1),
            value: CO(trip.cons), text: fmtC(trip.cons), color: trip === s ? t.link : t.dim }));
        if (items.some((d) => isNum(d.value))) U.bars(cv, t, q.x + 22, q.y + 84, q.w - 44, q.h - 108, items);
        else U.note(cv, t, q.x, q.y + 50, q.w, q.h - 50, tr('No comparison yet\nSee all readings under "Trips".'));
    }

    function liveDial(cv, t, p, v) {
        const live = liveConsumption(v.kw, v.speed, unit());
        const power = live.unit === 'kW', miles = live.unit === 'mi/kWh';
        const speed = U.num(D(v.speed), 0, speedUnit());
        let detail = power ? speed : U.num(v.kw, 1, 'kW') + '  ·  ' + speed;
        if (!isNum(v.kw)) detail = tr('No reading');
        else if (!isNum(v.speed)) detail = tr('Speed unavailable');
        else if (v.speed < 0.5) detail = tr('Stationary');
        else if (v.speed >= MIN_V && v.kw < 0) detail = tr('Energy recovery');
        const scale = power ? 20 : miles ? 8 : 50;
        return U.dial(cv, t, p, {
            min: miles ? 0 : -scale, max: scale, origin: 0, mark: 0,
            value: live.value, text: F(live.value, miles ? 2 : 1), unit: live.unit,
            label: power ? tr('Live power') : tr('Live consumption'), detail, color: v.kw < 0 ? U.GO : t.link,
        });
    }

    function drawCoach(cv, t, v) {
        if (!v.r.trips.open && v.st.trips.length) return drawParked(cv, t, v.st.trips);
        const r = v.r, o = r.trips.open, win = settings.get('window') || 5, slices = o ? r.slices : [];
        const w = lastKm(slices, win), cons = w.km >= 1 ? w.kwh / w.km * 100 : null;
        const cmp = isNum(cons) ? r.coach.compare(w.slices) : null;
        const vs = cmp && cmp.exp > 0 ? cmp.own / cmp.exp - 1 : null;
        const usual = cmp ? cmp.exp / w.km * 100 : null;
        const avg = o && o.km > 0.5 ? o.kwh / o.km * 100 : null;
        const range = isNum(v.e) && isNum(cons) && cons > 1 ? v.e / cons * 100 : null;
        const pc = U.cols(cv, [[770, 2], [758, 3]]);
        const p = U.panel(cv, t, pc[0], tr('Consumption'), 395);
        windows(cv, t, p, win);
        const side = liveDial(cv, t, p, v);
        const x = side.x, y = p.y, width = side.w;
        const status = !o ? tr('No active trip') : !isNum(cons) ? tr('Available after {0}', dist(1, mi() ? 1 : 0)) : cons < 0 ? tr('Energy gained') : null;
        const label = w.km >= 1 && w.km < win ? tr('Since start') : tr('Last {0}', dist(win, mi() ? 1 : 0));
        U.text(cv, label, x, y + 107, width * 0.53, 26, t.dim, U.bold);
        if (isNum(usual)) U.text(cv, tr('Usual {0}', fmtC(usual)), x + width, y + 107, width * 0.45, 24, t.dim, U.right);
        U.big(cv, t, x, y + 180, width, fmtC(cons), cU(), 76);
        U.text(cv, status || vsText(vs), x, y + 223, width, 29, vsColor(t, vs), U.bold);
        cv.fillRect(x, y + 246, width, 1.5, U.withAlpha(t.tick, 0.55));
        U.text(cv, tr('Est. range'), x, y + 301, width * 0.5, 26, t.dim);
        U.text(cv, dist(range, 0), x + width, y + 305, width * 0.48, 47, isNum(range) ? t.text : t.dim, U.boldRight);
        U.stats(cv, t, p, [[tr('This trip'), dist(o && o.km, 1)], [tr('Avg. ({0})', cU()), fmtC(avg)], [tr('Net energy'), U.num(o && o.kwh, 2, 'kWh')], [tr('Stored'), U.num(v.e, 1, 'kWh')]]);

        const q = U.panel(cv, t, pc[1], tr('Trip history ({0})', cU()), 260);
        const conditions = [isNum(v.amb) && fmtT(v.amb), v.mode && mode(v.mode)].filter(Boolean);
        if (conditions.length) U.heading(cv, t, q, conditions.join('  ·  '), null, 250);
        const al = along(slices, r.coach);
        if (!o || !al.own.some((p) => isNum(p[1]))) {
            const msg = !v.link ? tr('No battery data\nCheck the connection under "Diagnostics and demo".')
                : !o ? tr('Starts when you drive\nConsumption appears after {0}.', dist(1, mi() ? 1 : 0))
                : !isNum(v.e) ? tr('No energy reading yet\nWaiting for the battery.')
                    : !al.own.length ? tr('First reading after {0}\nThe chart shows your consumption as you drive.', dist(1, mi() ? 1 : 0))
                        : tr('No net consumption\nmi/kWh requires positive net consumption.');
            U.note(cv, t, q.x, q.y + 60, q.w, q.h - 60, msg);
            return;
        }
        const ys = al.own.concat(al.usual).map((q) => q[1]).filter(isNum);
        const lo = Math.min.apply(null, ys.concat(0)), hi = Math.max.apply(null, ys.concat(mi() ? 1 : 5));
        const yStep = G.niceStep(hi - lo, 6);
        const offset = D(Math.max(0, o.km - al.km)), end = offset + D(al.km);
        const xStep = G.niceStep(Math.max(5, end - offset), 6);
        const xMin = Math.floor(offset / xStep) * xStep, xMax = Math.ceil(Math.max(end, xMin + 5) / xStep) * xStep;
        U.legend(cv, t, q.x + 24, q.y + 93, q.w - 52, [[tr('This trip'), t.link], al.usual.some((p) => isNum(p[1])) && [tr('Usual at this speed'), t.dim, true]]);
        // A downhill section has no finite mi/kWh. Leave a gap instead of joining its neighbours.
        const series = [];
        function segments(list, style) {
            let pts = null;
            list.forEach((p) => {
                if (!isNum(p[1])) { pts = null; return; }
                if (!pts) { pts = []; series.push(Object.assign({ pts }, style)); }
                pts.push([p[0] + offset, p[1]]);
            });
        }
        segments(al.usual, { color: t.dim, width: 3, dash: true });
        segments(al.own, { color: t.link, width: 4, fill: 0.14 });
        U.chart(cv, t, q.x + 16, q.y + 106, q.w - 32, q.h - 126, {
            xMin, xMax, xStep, xUnit: unit(), yMin: Math.floor(lo / yStep) * yStep, yMax: Math.ceil(hi / yStep) * yStep, yStep,
            marks: lo < 0 ? [{ y: 0, color: t.text }] : [],
            series,
        });
    }

    function bar(coach, bin, label, color) {
        const val = coach.cons(bin);
        return { label, color, value: CO(val), text: fmtC(val), sub: bin && bin.km > 0 ? dist(bin.km, bin.km < 10 ? 1 : 0) : '' };
    }

    function drawSpeed(cv, t, v) {
        const b = v.st.bins, c = v.r.coach;
        const pc = U.cols(cv, [[978, 3], [550, 1]]);
        const p = U.panel(cv, t, pc[0], tr('Consumption by speed ({0})', speedUnit()));
        const labels = C.bandLabels(SPEED_EDGES.map((v) => Math.round(D(v))));
        const vals = b.speed.map((x) => c.cons(x));
        const tot = b.speed.reduce((a, x) => ({ km: a.km + x.km, kwh: a.kwh + x.kwh }), { km: 0, kwh: 0 });
        const avg = c.cons(tot);
        U.heading(cv, t, p, cU());
        const items = b.speed.map((x, i) => bar(c, x, labels[i], isNum(vals[i]) && vals[i] < avg ? U.GO : t.link));
        U.bars(cv, t, p.x + 24, p.y + 84, p.w - 48, p.h - 108, items, { mark: CO(avg) });

        const q = U.panel(cv, t, pc[1], tr('Speed comparison'));
        // Compare adjacent bands above 70 km/h. The percentage is energy per distance in both unit systems.
        let best = null;
        for (let i = vals.length - 1; i >= 4; i--) {
            const high = vals[i], low = vals[i - 1];
            if (isNum(low) && low > 0 && high > low && (!best || high - low > best.diff)) best = { i, diff: high - low };
        }
        const x = q.x + 28, w = q.w - 56;
        if (best) {
            const i = best.i;
            U.text(cv, tr('{0} % less energy', F(best.diff / vals[i] * 100, 0)), x, q.y + 123, w, 39, U.GO, U.bold);
            U.text(cv, tr('in the lower speed band'), x, q.y + 161, w, 26, t.dim);
            [i - 1, i].forEach((k, row) => U.row(cv, t, x, w, q.y + 221 + row * 50, labels[k] + ' ' + speedUnit(), fmtC(vals[k]) + ' ' + cU(), row ? t.text : U.GO));
        } else {
            U.note(cv, t, q.x, q.y + 62, q.w, 236, tr('Your readings\nBars appear after {0}\nper speed band.', dist(MIN_KM, mi() ? 1 : 0)));
        }
        cv.fillRect(x, q.y + 309, w, 1.5, U.withAlpha(t.tick, 0.6));
        U.row(cv, t, x, w, q.y + 367, tr('Average (line)'), isNum(CO(avg)) ? fmtC(avg) + ' ' + cU() : '--');
        U.row(cv, t, x, w, q.y + 422, tr('Stationary'), b.stand.h > 0.05 ? U.num(b.stand.kwh / b.stand.h, 1, 'kW') : '--');
        pg.command('BTN_ACT', tr('Conditions'), () => pg.turn(2));
    }

    function drawCond(cv, t, v) {
        const b = v.st.bins, c = v.r.coach;
        const pc = U.cols(cv, [[746, 1], [782, 1]]);
        const p = U.panel(cv, t, pc[0], tr('Outside temperature ({0})', tU()));
        const labels = C.bandLabels(TEMP_EDGES.map((v) => Math.round(T(v))));
        const temps = b.temp.map((x, i) => bar(c, x, labels[i], i <= 1 ? t.cold : i >= 4 ? t.warn : U.GO));
        const q = U.panel(cv, t, pc[1], tr('Drive mode and climate control'));
        const modes = ['eco', 'comfort', 'sport'];
        if (b.mode.adaptive) modes.push('adaptive');
        const other = modes.map((m) => bar(c, b.mode[m], mode(m), m === 'eco' ? U.GO : m === 'sport' ? t.warn : t.link));
        other.push(bar(c, b.climate.on, tr('Climate on'), t.warn), bar(c, b.climate.off, tr('Climate off'), U.GO));
        const vals = temps.concat(other).map((b) => b.value).filter(isNum);
        const scale = { min: Math.min.apply(null, vals.concat(0)), max: Math.max.apply(null, vals.concat(1)) };
        [p, q].forEach((r, i) => {
            U.heading(cv, t, r, cU());
            const data = i ? other : temps;
            if (data.some((d) => isNum(d.value))) U.bars(cv, t, r.x + 20, r.y + 84, r.w - 40, r.h - 108, data, scale);
            else U.note(cv, t, r.x, r.y + 50, r.w, r.h - 50, tr(i
                ? 'No comparison yet\nAt least {0} per mode or climate setting required.'
                : 'No comparison yet\nAt least {0} per temperature band required.', dist(MIN_KM, mi() ? 1 : 0)));
        });
        pg.command('BTN_ACT', tr('Speed'), () => pg.turn(1));
    }

    function drawTrips(cv, t, v) {
        const list = v.st.trips.slice().reverse();
        const tot = list.reduce((a, s) => ({ km: a.km + s.km, kwh: a.kwh + s.kwh }), { km: 0, kwh: 0 });
        const avg = tot.km > 0 ? tot.kwh / tot.km * 100 : null;
        const title = list.length ? tr(list.length === 1 ? '{0} trip' : '{0} trips', list.length) + '  ·  ' + dist(tot.km, 0)
            + '  ·  ' + U.num(tot.kwh, 1, 'kWh') + (isNum(CO(avg)) ? '  ·  ' + fmtC(avg) + ' ' + cU() : '') : tr('Trips');
        const columns = [[tr('Start'), 198], [tr('Distance'), 151], [tr('Energy'), 169], [cU(), 168], [tr('Avg. speed'), 198],
            [tr('Outside'), 133], [tr('Mode'), 165], [tr('Energy vs. usual'), 236]];
        const win = U.history(cv, t, pg, title, columns, list, (s) => [C.when(s.t0), dist(s.km, 1), U.num(s.kwh, 2, 'kWh'),
            { text: fmtC(s.cons), bold: true }, U.num(D(s.v), 0, speedUnit()), fmtT(s.amb), mode(s.mode),
            { text: isNum(s.vs) ? U.signed(s.vs * 100, 0, '%') : tr('Learning'), color: vsColor(t, s.vs) }],
        { empty: tr('No completed trips yet\nTrips are saved automatically.') });
        pg.command('BTN_ACT', win.next ? tr('Older trips') : tr('Back to top'), win.next || win.top);
    }

    function render() {
        const p = pg.page();
        if (eng.drawn) eng.drawn(p === 'coach' && !ctx.display.sheet);
        const t = U.theme(ctx.theme()), cv = ctx.canvas(W, H).clear(t.bg), v = eng.view();
        const interval = settings.get('sample'), fresh = U.fresh(v, Date.now(), interval);
        // A current reading can still be valid while the energy DID and its SOC fallback are missing.
        const staleEnergy = p === 'coach' && !v.demo && (!v.link || (fresh && fresh[1]));
        if (p === 'coach') drawCoach(cv, t, staleEnergy ? Object.assign({}, v, { e: null }) : v);
        else if (p === 'speed') drawSpeed(cv, t, v);
        else if (p === 'cond') drawCond(cv, t, v);
        else if (p === 'trips') drawTrips(cv, t, v);
        else {
            U.diagPage(cv, t, pg, eng.hv, eng.live, [[tr('Energy now'), U.num(v.e, 2, 'kWh')], [tr('Speed'), U.num(D(eng.live.speed), 1, speedUnit())],
                [tr('Drive mode'), eng.live.modeRaw], [tr('Climate control'), eng.live.climate], [tr('Vehicle state'), eng.live.cond], [tr('Last reading'), fresh ? fresh[0] : '--']]);
        }
        const parked = p === 'coach' && v.st.trips.length && isNum(v.kw);
        const status = v.r.trips.open ? { text: tr('Trip'), color: t.link }
            : parked && { text: 'Live ' + U.num(v.kw, 1, 'kW'), color: t.link };
        const badges = staleEnergy && v.link && isNum(v.kw) ? [{ text: tr('Battery energy unavailable'), color: 'warn' }, status] : U.badges(v, status, interval);
        pg.header(cv, t, badges);
        return ui.image('MAIN_GFX', cv);
    }
    ctx.loop('MAIN', 2, render);
    return render();
}

mgu.run({
    background(bg) { return engine(bg); },
    async start(ctx) {
        const eng = ctx.background && ctx.background.ok ? ctx.background : engine(ctx);
        startUi(ctx, eng).catch((e) => ctx.log.warn('first frame: ' + e));
    },
});
