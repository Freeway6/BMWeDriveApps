'use strict';
/**
 * Charge Curve - every charge as the battery saw it.
 *
 *   - recorded by itself (app.json autostart, without its screens): standing still, the battery's current is read
 *     every 20 s; when more than 1.2 kW go in, a charge has started and is read every few seconds (setting) until
 *     less than 0.4 kW go in for 90 s, or the car drives off. Only while the head unit is on: a charge it sleeps
 *     through is closed at the next start with the charge level then (marked partial).
 *   - per charge: the curve (power over charge level, cell temperature), energy into the battery, peak and mean
 *     power, the time each 10 % took (10 -> 80 %), cost from the price set (with charging losses, estimated).
 *   - comparison: each charge against a reference, the one pinned or else the DC charge that was fastest over the
 *     same charge range.
 *   - learning: the most each charge level x cell temperature band has taken on DC (st.grid), also written to
 *     /tmp/i4ev-charge-grid.json for the Precondition app.
 *   - the car locked and left: no reads (they would keep it awake), except for 10 minutes after it was left (a plug
 *     put in after walking away) and while a charge is going on.
 *
 * Values come from the battery unit over UDS (lib/ev_hv.js); speed and vehicle state over SOME/IP.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { tr } = require('./ev_i18n');
const { Hv } = require('./ev_hv');
const { watchCar } = require('./ev_signals');
const C = require('./ev_core');
const { ChargeTracker, readChargeLevel, curveSoc, between, span, reference, DC_KW } = require('./ev_charge');
const { DemoCharge, demoSessions } = require('./ev_demo');
const M = require('./ev_model');
const U = require('./ev_ui');
const { forecast, minutesTo } = require('./ev_forecast');

const { isNum } = C;
const W = 1600, H = 520;
const SHARED = '/tmp/i4ev-charge-grid.json';
const IDLE_MS = 20000;
const LEFT_GRACE = 10 * 60000;
const LOSS = { DC: 1.05, AC: 1.1 };      // energy from the charger per kWh into the battery (estimate)
const NAMES = { live: 'Now', curve: 'Curve', log: 'Sessions', diag: 'Diagnostics' };
const SHOWN_MS = 5000;                     // the screen counts as up when it was drawn this recently (besides the kit's word)
const SHOWN_READ_MS = 2500;                // the screen up, not charging: read this often

/* ---------------- the recorder: runs from the start, with or without the screens ---------------- */
function engine(env) {
    const { log, settings, spec } = env;
    const store = new C.Store(env.dataDir, 'charges.json', { sessions: [], open: null, grid: {}, pick: {}, sign: null, pinned: null }, log);
    const st = store.data;
    const hv = new Hv(env.signals, log, spec.config && spec.config.hv);
    hv.usePick(st.pick);
    const live = watchCar(env.signals, log, ['speed', 'env', 'cond', 'eff', 'lsc']);
    const now = { kwIn: null, v: null, a: null, soc: null, socSource: null, bms: null, temp: null, energy: null, t: 0, socT: 0 };
    let visible = false, drawnT = 0, diagnose = false, stopped = false, leftSince = 0, lastIdle = 0, lastTemp = 0, resumed = false, gridDirty = false;
    let wake = null;
    // the screen is up: the kit says so, or it was drawn just now (whoever looks at it is in the car: read, left or not)
    const shown = () => visible || Date.now() - drawnT < SHOWN_MS;
    const share = () => {
        try { C.writeJson(SHARED, { t: Date.now(), battery: settings.get('battery'), grid: st.grid }, 0o644); gridDirty = false; } catch (e) { log.warn('shared grid: ' + e); }
    };
    const tracker = new ChargeTracker(st, {
        onStart: (o) => { log.info('charge started at ' + G.fmt(o.soc0, 1) + ' %'); store.save(true); },
        onClose: (s) => {
            log.info('charge ' + s.kind + ' ' + G.fmt(s.soc0, 1) + ' -> ' + G.fmt(s.soc1, 1) + ' %, ' + G.fmt(s.kwh, 1) + ' kWh, peak ' + G.fmt(s.peak, 0) + ' kW (' + s.reason + ')');
            if (s.kind === 'AC' && !settings.get('logAc')) st.sessions.pop();
            st.pick = hv.pick;
            store.save(true);
            share();
        },
    });
    const applySign = () => hv.applySign(settings.get('signMode'), st.sign);
    applySign();
    settings.onChange((k) => { if (k === 'signMode') applySign(); });
    share();

    const cellT = () => {
        if (now.temp && (isNum(now.temp.min) || isNum(now.temp.avg))) return isNum(now.temp.min) ? now.temp.min : now.temp.avg;
        if (live.batt) return isNum(live.batt.min) ? live.batt.min : live.batt.avg;
        return null;
    };

    async function readLevel() {
        await readChargeLevel(hv, now);
        // Only Diagnostics needs a second read to compare the raw percentage with the usable one.
        now.bms = null;
        if (diagnose && shown() && now.socSource === 'energy') now.bms = await hv.value('soc');
    }

    // Power and temperature can still update when the charge level has stopped updating.
    function current(t) {
        const age = t - now.socT;
        if (hv.available && age >= 0 && age <= U.STALE_MS) return now;
        return Object.assign({}, now, { soc: null, socSource: null, bms: null, energy: null });
    }

    async function read(open) {
        const p = await hv.power(true, open ? 6000 : 0), t = Date.now();
        if (p) {
            const s = hv.learnSign(p, live.speed);
            if (s) { st.sign = s; store.save(true); }
            now.kwIn = -p.kw; now.v = p.v; now.a = p.a; now.t = t;
        }
        // the charge level: every read while the screen is up or no charge goes on, else every 10 s
        if (!open || shown() || !isNum(now.soc) || t < now.socT || t - now.socT >= 10000) await readLevel();
        if (t - lastTemp > (open ? 20000 : 60000)) { const g = await hv.group('temp'); if (g) { now.temp = g; lastTemp = t; } }
        const level = current(Date.now());
        // the current's direction from the charge level going up or down (an AC charge, the car's own draw): vote()
        // above learns it only from a DC charge or a long drive, and a wrong one hides every AC charge
        if (p) {
            const s = hv.learnTrend(p, level.soc, level.energy && level.energy.cap, t);
            if (s) { st.sign = s; store.save(true); now.kwIn = -p.kw; }
        }
        if (!resumed && level.soc !== null) {
            resumed = true;
            const soc = curveSoc(tracker.open, level);
            if (tracker.resume(t, soc)) log.info('a charge the head unit slept through: closed at ' + G.fmt(soc, 1) + ' %');
        }
        if (!p) return;
        const T = cellT();
        const ev = tracker.sample({ t, kwIn: now.kwIn, soc: level.soc, socSource: level.socSource, cellT: T, cellTmax: now.temp && now.temp.max, speed: live.speed,
            stored: level.energy && level.energy.stored });
        const o = tracker.open;
        if (ev === 'start' && o) {
            const odo = await hv.value('odo'), dc = await hv.value('dcPlug');
            if (odo !== null) o.odo = odo;
            if (dc === 1) o.dc = true;
        }
        const soc = curveSoc(o, level);
        if (o && now.kwIn > 15 && isNum(soc) && isNum(T) && M.learn(st.grid, soc, T, now.kwIn)) gridDirty = true;
        if (o) store.save(false, 30000);
        if (gridDirty && (!o || Math.random() < 0.05)) share();
    }

    const sleep = (ms) => new Promise((res) => { const tm = setTimeout(() => { wake = null; res(); }, ms); wake = () => { clearTimeout(tm); wake = null; res(); }; });
    async function loop() {
        await hv.init();
        while (!stopped) {
            let wait = 3000;
            try {
                const t = Date.now();
                if (live.left()) { if (!leftSince) leftSince = t; } else leftSince = 0;
                const open = !!tracker.open, moving = isNum(live.speed) && live.speed > 3;
                if (hv.available && !demoOn()) {
                    if (open) { await read(true); wait = (settings.get('sample') || 2) * 1000; }
                    // the screen up: every few seconds, whatever the car's state says (it may count as left with
                    // someone in it); else only standing, not left (or just), every IDLE_MS: reads keep the car awake
                    else if (shown()) { await read(false); lastIdle = t; wait = SHOWN_READ_MS; }
                    else if (!moving && (!leftSince || t - leftSince < LEFT_GRACE) && t - lastIdle >= IDLE_MS) {
                        await read(false); lastIdle = t; wait = IDLE_MS;
                    }
                }
                if (demoOn()) demoTick();
            } catch (e) { log.warn('read: ' + (e && e.message || e)); }
            await sleep(Math.max(500, wait));
        }
    }

    /* ---------- demo: a DC charge going on for 14 minutes, and the charges before it ---------- */
    let demo = null;
    const demoOn = () => settings.get('demo') === 'on' || (settings.get('demo') === 'auto' && !hv.available && !now.t && !now.socT);
    function demoTick() {
        if (!demo) {
            const st0 = { sessions: demoSessions(9), open: null, grid: {}, pinned: null };
            st0.sessions.filter((s) => s.kind === 'DC').forEach((s) => s.points.forEach((p) => M.learn(st0.grid, p[1], p[3], p[2])));
            demo = { st: st0, tr: new ChargeTracker(st0), c: new DemoCharge({ soc0: 11, cellT: 16, charger: 200 }), t0: Date.now() - 14 * 60000 };
            for (let s = 0; s <= 14 * 60; s += 10) { const p = demo.c.at(s / 60); demo.tr.sample({ t: demo.t0 + s * 1000, kwIn: p.kw, soc: p.soc, cellT: p.cellT, cellTmax: p.cellT + 2, speed: 0, stored: p.soc * 0.807 }); }
        }
        const p = demo.c.at((Date.now() - demo.t0) / 60000);
        demo.now = { kwIn: p.kw, soc: p.soc, temp: { min: p.cellT, max: p.cellT + 2, avg: p.cellT + 1 }, energy: { stored: p.soc * 0.807, cap: 80.7 }, t: Date.now() };
        demo.tr.sample({ t: Date.now(), kwIn: p.kw, soc: p.soc, cellT: p.cellT, cellTmax: p.cellT + 2, speed: 0, stored: p.soc * 0.807 });
    }

    loop();
    return {
        ok: true, hv, live, st, store, settings,
        setVisible(v) { visible = v; if (v && wake) wake(); },
        /** A frame was drawn: the screen is up (also when the kit has not said so); after a pause, read now. */
        drawn(diag) { const was = shown(); drawnT = Date.now(); diagnose = !!diag; if (!was && wake) wake(); },
        shown,
        /** What the screens show: the real recorder's, or the demo's. */
        view() {
            if (demoOn()) { if (!demo) demoTick(); return { demo: true, st: demo.st, open: demo.st.open, now: demo.now, link: true }; }
            return { demo: false, st, open: st.open, now: current(Date.now()), link: hv.available, cellT: cellT(), left: !!leftSince, readT: hv.lastOk };
        },
        pin(id) { const s = demoOn() && demo ? demo.st : st; s.pinned = s.pinned === id ? null : id; store.save(true); },
        stop() { stopped = true; if (wake) wake(); },
    };
}

/* ---------------- the screens ---------------- */
function startUi(ctx, eng) {
    const { ui, settings } = ctx;
    const F = C.fmt;
    const pages = () => ['live', 'curve', 'log'].concat(settings.get('diagPage') ? ['diag'] : []);
    const pg = U.pager(ctx, pages, NAMES, render);
    const tU = () => (settings.get('tempUnit') === 'f' ? '°F' : '°C');
    const T = (c) => C.temp(c, settings.get('tempUnit'));
    const fmtT = (c) => U.num(T(c), 0, tU());
    const cost = (s) => {
        const price = settings.get(s.kind === 'DC' ? 'priceDc' : 'priceAc');
        return isNum(s.kwh) && price > 0 ? s.kwh * LOSS[s.kind] * price : null;
    };
    let selected = null, lastDemo = null;
    if (ui.onVisible) ui.onVisible((name, on) => {
        if (name === 'MAIN') eng.setVisible(on);
    });
    if (ui.isVisible && ui.isVisible('MAIN')) eng.setVisible(true);

    // A charge can end while the list is open. Remember the id the user chose, not its index.
    const show = (s) => { selected = s ? s.id : null; return pg.turn(1); };
    const position = (list) => Math.max(0, list.findIndex((s) => s.id === selected));
    const showLog = () => pg.turn(2);
    const curvePts = (s) => ((s && s.points) || []).filter((p) => isNum(p[1]) && isNum(p[2])).map((p) => [p[1], p[2]]);
    // Checking all saved curves for the best match can be expensive at 60 fps. A recording only
    // changes the comparison when the range, type, history or pin changes.
    let refKey, refValue;
    function comparison(v, s) {
        const list = v.st.sessions, last = list[list.length - 1];
        const key = [v.demo, s.id, s.kind, s.soc0, s.soc1, last && last.id, list.length, v.st.pinned].join('|');
        if (key !== refKey) { refValue = reference(list, s, v.st.pinned); refKey = key; }
        return refValue;
    }

    /** Keep an 11 kW AC charge readable. Use the same remaining curve as the time estimate. */
    function powerScale(pts) {
        const peak = Math.max.apply(null, [1].concat(pts.map((p) => p[1])));
        const step = G.niceStep(peak, 5);
        return { yMin: 0, yMax: Math.ceil(peak * 1.04 / step) * step, yStep: step };
    }

    function drawLive(cv, t, v) {
        const o = v.open, n = v.now || {}, list = v.st.sessions, last = list[list.length - 1];
        const pc = U.cols(cv, [[740, 2], [788, 3]]);
        const target = Number(settings.get('target'));
        const fresh = U.fresh({ demo: v.demo, link: v.link, readT: n.socT });
        const kw = isNum(n.kwIn) && Date.now() - (n.t || 0) < 30000 ? n.kwIn : null;
        const soc = n.soc, onCurve = curveSoc(o, n), fallback = n.socSource === 'bms';
        const cT = isNum(v.cellT) ? v.cellT : n.temp && n.temp.min;
        const cells = n.temp && isNum(n.temp.max) && isNum(cT) ? F(T(cT), 0) + '–' + fmtT(n.temp.max) : fmtT(cT);
        const kind = o && (o.dc || o.peak > DC_KW ? 'DC' : 'AC');
        const title = o ? tr('{0} charging', kind) : isNum(soc) ? tr('Battery') : tr('Charge level');
        const r = U.panel(cv, t, pc[0], title);
        if (fresh && !isNum(soc)) U.heading(cv, t, r, tr('Charge level unavailable'), t.warn);
        else if (fresh) U.heading(cv, t, r, (fallback ? tr('Fallback  ·  ') : '') + fresh[0], fallback || fresh[1] ? t.warn : t.dim);
        else if (o) U.heading(cv, t, r, tr('Since {0}', C.when(o.t0)));
        const side = U.dial(cv, t, r, { min: 0, max: 100, value: soc, text: F(soc, 1), unit: '%', label: fallback ? tr('BMS charge level') : tr('Charge level'),
            mark: target, color: fallback ? t.warn : o ? U.GO : t.link, detail: tr('Target {0} %', target) });
        const x = side.x, w = side.w, y = r.y;
        let fc = null;
        if (o) {
            if (isNum(kw) && isNum(onCurve)) {
                fc = forecast(onCurve, cT, kw, { battery: settings.get('battery'), usable: n.energy && n.energy.cap, grid: v.st.grid, peak: o.peak, ac: kind === 'AC' });
            }
            const eta = minutesTo(fc, target), reached = isNum(onCurve) && onCurve >= target;
            cv.text(tr('Charging power'), x, y + 100, 26, t.dim);
            U.big(cv, t, x, y + 185, w, isNum(kw) ? F(Math.max(0, kw), kind === 'AC' ? 1 : 0) : '--', 'kW', 94, U.GO);
            const end = isNum(eta) && !reached ? tr('  ·  around {0}', C.when(Date.now() + eta * 60000)) : '';
            U.text(cv, tr('To {0} %', target) + end, x, y + 246, w, 26, t.dim);
            U.text(cv, reached ? tr('Target reached') : isNum(eta) ? U.minutes(eta) : tr('No estimate'), x, y + 315, w, 64, reached ? U.GO : t.text, U.bold);
            const peakLabel = isNum(o.peakSoc) ? tr('Peak at {0} %', F(o.peakSoc, 0)) : tr('Peak');
            U.stats(cv, t, r, [[tr('Charged'), U.num(o.kwh, 1, 'kWh')], [tr('Duration'), C.dur(o.t1 - o.t0)], [tr('Cells'), cells], [peakLabel, U.num(o.peak, 0, 'kW')]]);
        } else {
            const energy = n.energy || {};
            U.text(cv, !v.link ? tr('No connection') : !isNum(soc) ? tr('Waiting for data') : tr('Not charging'), x, y + 126, w, 39, isNum(soc) ? t.text : t.warn, U.bold);
            U.text(cv, isNum(kw) ? tr('Battery {0}', U.flow(kw)) : tr('Battery power unknown'), x, y + 177, w, 27, t.dim);
            if (last) U.action(cv, t, x, y + 232, Math.min(290, w), tr('Last session'), 'last', () => show(last), null, 'right');
            else U.text(cv, tr('Recording starts when charging begins'), x, y + 253, w, 26, t.link);
            U.stats(cv, t, r, [[tr('Stored'), U.num(energy.stored, 1, 'kWh')], [tr('Usable'), U.num(energy.cap, 1, 'kWh')], [tr('Cells'), cells]]);
        }
        pg.command('BTN_ACT', last ? tr('Last session') : tr('Curve'), () => show(last));
        pg.command('BTN_PIN', tr('Sessions'), showLog);

        const s = o ? Object.assign({}, o, { kind }) : last;
        const q = U.panel(cv, t, pc[1], o ? tr('Charging progress') : s ? tr('Last session') : tr('Charging curve'));
        if (!s) {
            U.note(cv, t, q.x, q.y + 48, q.w, q.h - 48, !v.link
                ? tr('No battery data yet\nCheck Diagnostics in Settings for missing readings.')
                : tr('No sessions yet\nThe curve is recorded automatically when charging.'));
            return;
        }
        const ref = comparison(v, s), own = curvePts(s), prev = curvePts(ref);
        const rest = fc ? fc.map((p) => [p[1], p[2]]) : [];
        const point = isNum(kw) && isNum(onCurve) && o ? [onCurve, Math.max(0, kw), U.GO] : null;
        if (point) own.push(point);
        U.heading(cv, t, q, o ? tr('Started at {0}', U.num(o.soc0, 1, '%')) : s.kind + '  ·  ' + C.when(s.t0));
        U.legend(cv, t, q.x + 24, q.y + 91, q.w - 52, [[tr('Power (kW)'), U.GO], ref && [tr('Reference {0}', C.when(ref.t0)), t.dim], rest.length > 1 && [tr('Forecast'), t.link, true]]);
        const scale = powerScale(own.concat(prev, rest));
        const ch = U.chart(cv, t, q.x + 16, q.y + 102, q.w - 32, q.h - 122, Object.assign(scale, {
            xMin: 0, xMax: 100, xStep: 10, xFmt: (v) => v + ' %', cursor: point,
            series: [{ pts: prev, color: t.dim, width: 2.5 }, { pts: rest, color: t.link, dash: true, width: 3.5 },
                { pts: own, color: U.GO, width: 4, fill: 0.14 }], empty: tr('Waiting for charge level'),
        }));
        if (o) {
            const xx = ch.X(target);
            cv.fillRect(xx - 1, ch.py, 2, ch.ph, U.withAlpha(t.text, 0.48));
            cv.text(tr('Target'), xx - 9, ch.py + 23, 21, t.text, U.boldRight);
        }
    }


    function drawCurve(cv, t, v) {
        const list = v.st.sessions.slice().reverse(), index = position(list), s = list[index];
        if (!s) {
            const e = U.panel(cv, t, null, tr('Saved sessions'));
            U.note(cv, t, e.x, e.y, e.w, e.h, tr('No completed sessions yet\nSee the current curve under "Now".'));
            pg.command('BTN_ACT', tr('Now'), () => pg.turn(0));
            pg.command('BTN_PIN', tr('Sessions'), showLog);
            return;
        }
        pg.reveal('log', index);
        const pc = U.cols(cv, [[668, 2], [860, 3]]);
        const r = U.panel(cv, t, pc[0], s.kind + '  ·  ' + C.when(s.t0));
        U.heading(cv, t, r, tr('{0} of {1}', index + 1, list.length));
        const ref = comparison(v, s), c = cost(s), sp = span(s), refMin = sp && ref ? between(ref, sp.a, sp.b) : null;
        const pinned = s.id === v.st.pinned;
        const pin = () => { eng.pin(s.id); return render(); };
        const toggle = pinned ? tr('Unpin reference') : tr('Set as reference');
        const rows = [
            [tr('Charge level'), tr('{0} to {1}', F(s.soc0, 1), F(s.soc1, 1)) + ' %'],
            [tr('Energy'), U.num(s.kwh, 1, 'kWh') + (isNum(c) ? tr('  ·  approx. €{0}', F(c, 2)) : '')],
            [tr('Duration'), C.dur(s.t1 - s.t0) + (s.partial ? tr('  ·  incomplete') : ''), s.partial ? t.warn : null],
            [tr('Peak / average'), F(s.peak, 0) + ' / ' + U.num(s.avg, 0, 'kW')],
            [tr('Cells'), tr('{0} to {1}', fmtT(s.temp0), fmtT(s.temp1)) + (isNum(s.tmax) ? '  ·  max. ' + fmtT(s.tmax) : '')],
            [sp ? sp.a + '–' + sp.b + ' %' : tr('Comparison time'), sp ? C.dur(sp.min * 60000) + (isNum(refMin) ? '  ·  Ref. ' + C.dur(refMin * 60000) : '') : '--'],
            [tr('Compared with'), ref ? C.when(ref.t0) + (v.st.pinned === ref.id ? tr('  ·  pinned') : tr('  ·  automatic')) : tr('No comparison'), ref && t.link],
        ];
        rows.forEach((d, k) => U.row(cv, t, r.x + 28, r.w - 56, r.y + 98 + 44 * k, d[0], d[1], d[2]));
        const y = r.y + r.h - 74, bw = (r.w - 66) / 3;
        U.action(cv, t, r.x + 21, y, bw, tr('Newer'), 'newer', index ? () => show(list[index - 1]) : null, null, 'left');
        U.action(cv, t, r.x + 33 + bw, y, bw, tr('Older'), 'older', index < list.length - 1 ? () => show(list[index + 1]) : null, null, 'right');
        U.action(cv, t, r.x + 45 + 2 * bw, y, bw, toggle, 'pin', pin, pinned ? t.warn : t.link);
        pg.command('BTN_ACT', index === list.length - 1 ? tr('Latest session') : tr('Older session'), () => show(list[(index + 1) % list.length]));
        pg.command('BTN_PIN', toggle, pin);

        const q = U.panel(cv, t, pc[1], tr('Power (kW)'));
        U.legend(cv, t, q.x + 230, q.y + 46, q.w - 258, [[pinned ? tr('Pinned reference') : tr('Selected'), U.GO], ref && [tr('Comparison'), t.link]]);
        const own = curvePts(s), prev = curvePts(ref), both = own.concat(prev);
        const charges = both.map((p) => p[0]);
        const lo = both.length ? Math.max(0, Math.floor(Math.min.apply(null, charges) / 10) * 10) : 0;
        const hi = both.length ? Math.min(100, Math.ceil(Math.max.apply(null, charges) / 10) * 10) : 100;
        const axes = { xMin: hi > lo ? lo : 0, xMax: hi > lo ? hi : 100, xStep: 10, xFmt: (v) => v + ' %' };
        U.chart(cv, t, q.x + 16, q.y + 64, q.w - 32, 194, Object.assign(powerScale(both), axes, {
            series: [{ pts: prev, color: t.link, width: 2.5 }, { pts: own, color: U.GO, width: 4, fill: 0.14 }], empty: tr('No power curve'),
        }));
        const temps = (a) => ((a && a.points) || []).filter((p) => isNum(p[1]) && isNum(p[3])).map((p) => [p[1], T(p[3])]);
        const tp = temps(s), refTemps = temps(ref), all = tp.concat(refTemps).map((p) => p[1]);
        const tl = all.length ? Math.floor(Math.min.apply(null, all) / 5) * 5 : 0;
        const th = all.length ? Math.ceil(Math.max.apply(null, all) / 5) * 5 + 5 : 40;
        cv.text(tr('Cell temperature ({0})', tU()), q.x + 28, q.y + 293, 27, t.text, U.bold);
        U.legend(cv, t, q.x + 285, q.y + 293, q.w - 313, [[tr('Selected'), t.warn], refTemps.length && [tr('Comparison'), t.link]]);
        U.chart(cv, t, q.x + 16, q.y + 303, q.w - 32, q.h - 313, Object.assign({}, axes, {
            yMin: tl, yMax: th, yStep: G.niceStep(th - tl, 3),
            series: [{ pts: refTemps, color: t.link, width: 2.5 }, { pts: tp, color: t.warn, width: 3.5 }], empty: tr('No cell temperature'),
        }));
    }

    function drawLog(cv, t, v) {
        const list = v.st.sessions.slice().reverse(), index = position(list);
        const total = list.reduce((a, s) => a + (s.kwh || 0), 0);
        const money = list.reduce((a, s) => a + (cost(s) || 0), 0);
        const title = list.length ? tr(list.length === 1 ? '{0} session' : '{0} sessions', list.length) + '  ·  ' + F(total, 1) + ' kWh'
            + (money > 0 ? tr('  ·  approx. €{0}', F(money, 2)) : '') : tr('Sessions');
        const wide = U.span(cv).more >= 300;
        const columns = [[tr('Start'), 202], [tr('Type'), 76], [tr('Charge level'), 170], [tr('Duration'), 142], [tr('Energy'), 153], [tr('Peak'), 137],
            [tr('Average'), 132], [tr('Charging time'), 236]].concat(wide ? [[tr('Cells'), 188]] : [], [[tr('Cost'), 146]]);
        U.history(cv, t, pg, title, columns, list, (s) => {
            const sp = span(s), c = cost(s), pinned = v.st.pinned === s.id;
            return [{ text: (pinned ? 'Ref. ' : '') + C.when(s.t0), color: pinned ? t.link : null }, { text: s.kind, color: s.kind === 'DC' ? U.GO : null },
                tr('{0} to {1}', F(s.soc0, 0), F(s.soc1, 0)) + ' %', { text: C.dur(s.t1 - s.t0), color: s.partial ? t.warn : null },
                { text: U.num(s.kwh, 1, 'kWh'), bold: true }, U.num(s.peak, 0, 'kW'), U.num(s.avg, 0, 'kW'),
                sp ? sp.a + '–' + sp.b + ' %  ·  ' + C.dur(sp.min * 60000) : '--']
                .concat(wide ? [tr('{0} to {1}', fmtT(s.temp0), fmtT(s.temp1))] : [], [isNum(c) ? tr('€{0}', F(c, 2)) : '--']);
        }, { selected: index, select: show, empty: tr('No completed sessions yet\nSessions are added automatically after charging.') });
        pg.command('BTN_ACT', tr('Next session'), () => {
            if (!list.length) return pg.turn(0);
            const next = (index + 1) % list.length;
            selected = list[next].id;
            pg.reveal('log', next);
            return render();
        });
        pg.command('BTN_PIN', tr('Open curve'), () => show(list[index]));
    }

    function render() {
        const p = pg.page();
        if (eng.drawn) eng.drawn(p === 'diag' && !ctx.display.sheet);
        const t = U.theme(ctx.theme()), cv = ctx.canvas(W, H).clear(t.bg), v = eng.view();
        if (lastDemo !== v.demo) { selected = null; pg.seek('log', 0); lastDemo = v.demo; }
        if (p === 'live') drawLive(cv, t, v);
        else if (p === 'curve') drawCurve(cv, t, v);
        else if (p === 'log') drawLog(cv, t, v);
        else {
            const n = v.now, e = n.energy;
            let level = U.num(n.soc, 2, '%');
            if (e) level += '  ·  ' + tr('{0} of {1} kWh', F(e.stored, 2), F(e.cap, 2));
            if (isNum(n.bms)) level += '  ·  BMS ' + U.num(n.bms, 2, '%');
            else if (n.socSource === 'bms') level += tr('  ·  BMS fallback');
            U.diagPage(cv, t, pg, eng.hv, eng.live, [[tr('Learned bins'), String(Object.keys(v.st.grid || {}).length)], [tr('Speed'), U.num(eng.live.speed, 1, 'km/h')],
                [tr('Vehicle state'), (eng.live.cond == null ? '--' : String(eng.live.cond)) + (v.left ? tr('  (parked, read for 10 min with display off)') : '')],
                [tr('Battery now'), U.flow(v.now && isNum(v.now.kwIn) ? v.now.kwIn : null) + (v.now && isNum(v.now.v) ? '   ' + F(v.now.v, 1) + ' V  ' + F(v.now.a, 2) + ' A' : '')],
                [tr('Charge level now'), level], [tr('Last reading'), U.fresh(v) ? U.fresh(v)[0] : '--']]);
            pg.command('BTN_PIN', tr('Now'), () => pg.turn(0));
        }
        const charging = v.open && isNum(v.now.kwIn) && v.now.kwIn > 0.4 && Date.now() - v.now.t < 30000;
        pg.header(cv, t, U.badges(v, charging && { text: tr('Charging'), color: U.GO }));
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
