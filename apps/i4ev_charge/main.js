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
 *   - live on the iPhone and the Apple Watch (setting "Live", app.json config.live.relay): the state every few
 *     seconds while charging (every 5 minutes else) with what the rest of the charge should take, and the curve,
 *     end-to-end encrypted to the owner's relay through the Store's internet uplink (lib/ev_live.js, ev_livedoc.js).
 *     Pairing: the QR code on the iPhone page.
 *
 * Values come from the battery unit over UDS (lib/ev_hv.js); speed and vehicle state over SOME/IP.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { Hv } = require('./ev_hv');
const { watchCar } = require('./ev_signals');
const C = require('./ev_core');
const { ChargeTracker, usableSoc, curveSoc, between, span, reference, DC_KW } = require('./ev_charge');
const { DemoCharge, demoSessions } = require('./ev_demo');
const M = require('./ev_model');
const U = require('./ev_ui');
const { LiveLink } = require('./ev_live');
const D = require('./ev_livedoc');

const { isNum } = C;
const W = 1600, H = 520;
const SHARED = '/tmp/i4ev-charge-grid.json';
const IDLE_MS = 20000;
const LEFT_GRACE = 10 * 60000;
const LOSS = { DC: 1.05, AC: 1.1 };      // energy from the charger per kWh into the battery (estimate)
const NAMES = { live: 'Jetzt', curve: 'Kurve', log: 'Ladungen', phone: 'iPhone', diag: 'Diagnose' };
const IDLE_LIVE_MS = 5 * 60000;            // live, not charging: the state this often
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
    // live on the iPhone: the link sends in a loop of its own; liveNow: send at the next round (a start, an end)
    const liveCfg = (spec.config && spec.config.live) || {};
    const link = new LiveLink({ dataDir: env.dataDir, log, relay: liveCfg.relay || null, tls: liveCfg.tls, enabled: () => !!settings.get('live') });
    let liveStateAt = 0, liveCurveAt = 0, liveCurveKey = '', liveNow = true;

    const share = () => {
        try { C.writeJson(SHARED, { t: Date.now(), battery: settings.get('battery'), grid: st.grid }, 0o644); gridDirty = false; } catch (e) { log.warn('shared grid: ' + e); }
    };
    const tracker = new ChargeTracker(st, {
        onStart: (o) => { log.info('charge started at ' + G.fmt(o.soc0, 1) + ' %'); store.save(true); liveNow = true; },
        onClose: (s) => {
            log.info('charge ' + s.kind + ' ' + G.fmt(s.soc0, 1) + ' -> ' + G.fmt(s.soc1, 1) + ' %, ' + G.fmt(s.kwh, 1) + ' kWh, peak ' + G.fmt(s.peak, 0) + ' kW (' + s.reason + ')');
            if (s.kind === 'AC' && !settings.get('logAc')) st.sessions.pop();
            st.pick = hv.pick;
            store.save(true);
            share();
            liveNow = true;
        },
    });
    const applySign = () => hv.applySign(settings.get('signMode'), st.sign);
    applySign();
    settings.onChange((k) => { if (k === 'signMode') applySign(); if (k === 'live' || k === 'target' || k === 'battery') liveNow = true; });
    share();

    const cellT = () => {
        if (now.temp && (isNum(now.temp.min) || isNum(now.temp.avg))) return isNum(now.temp.min) ? now.temp.min : now.temp.avg;
        if (live.batt) return isNum(live.batt.min) ? live.batt.min : live.batt.avg;
        return null;
    };

    // Both kWh values must come from the same reply. The direct BMS percentage can differ
    // from the usable charge shown in the instrument cluster, even at the same instant.
    async function readLevel() {
        const energy = await hv.group('energy'), usable = usableSoc(energy);
        const value = usable === null ? await hv.value('soc') : usable;
        const valid = isNum(value) && value >= 0 && value <= 100;
        const source = !valid ? null : usable === null ? 'bms' : 'energy';
        if (source !== now.socSource) hv.trendW = null; // a change of scale is not a change of current direction
        now.socSource = source;
        now.soc = valid ? value : null;
        now.energy = usable === null ? null : energy;
        if (valid) now.socT = Date.now();
        // Only Diagnostics needs a second read to compare the raw percentage with the usable one.
        now.bms = null;
        if (diagnose && shown() && usable !== null) now.bms = await hv.value('soc');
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

    /**
     * Live: the state while charging every liveEvery seconds (else every 5 minutes), the curve when it has grown
     * (at most every minute while charging). Only real readings: nothing in the demo.
     */
    const liveOpts = (t) => ({ t, seq: t, target: Number(settings.get('target')), battery: settings.get('battery'),
        price: { DC: settings.get('priceDc'), AC: settings.get('priceAc') }, loss: LOSS });
    function liveTick(t) {
        if (!link.enabled() || demoOn() || !hv.available) return;
        const v = { st, open: st.open, now: current(t), cellT: cellT(), link: hv.available }, o = st.open;
        // A new timestamp tells the phone it has a new observation. Wait for a real reading.
        const hasLevel = isNum(curveSoc(o, v.now));
        if (hasLevel && (liveNow || t - liveStateAt >= (o ? Math.max(5, settings.get('liveEvery') || 15) * 1000 : IDLE_LIVE_MS))) {
            link.put('state', D.stateDoc(v, liveOpts(t)));
            liveStateAt = t;
        }
        const s = o || st.sessions[st.sessions.length - 1];
        const key = s ? s.id + ':' + (s.points ? s.points.length : 0) + ':' + (o ? 'open' : 'done') : 'none';
        if (key !== liveCurveKey && (liveNow || !o || t - liveCurveAt >= 60000)) {
            link.put('curve', D.curveDoc(v, liveOpts(t)));
            liveCurveKey = key;
            liveCurveAt = t;
        }
        liveNow = liveNow && !hasLevel;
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
                liveTick(Date.now());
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
        ok: true, hv, live, st, store, settings, link,
        setVisible(v) { visible = v; if (v && wake) wake(); },
        /** A frame was drawn: the screen is up (also when the kit has not said so); after a pause, read now. */
        drawn(diag) { const was = shown(); drawnT = Date.now(); diagnose = !!diag; if (!was && wake) wake(); },
        shown,
        /** Live: send the state and curve now (button), a new pairing (button, twice). */
        liveSend() { liveNow = true; liveCurveKey = ''; if (wake) wake(); },
        liveRekey() { link.rekey(); liveNow = true; liveCurveKey = ''; if (wake) wake(); },
        /** What the screens show: the real recorder's, or the demo's. */
        view() {
            if (demoOn()) { if (!demo) demoTick(); return { demo: true, st: demo.st, open: demo.st.open, now: demo.now, link: true }; }
            return { demo: false, st, open: st.open, now: current(Date.now()), link: hv.available, cellT: cellT(), left: !!leftSince, readT: hv.lastOk };
        },
        pin(id) { const s = demoOn() && demo ? demo.st : st; s.pinned = s.pinned === id ? null : id; store.save(true); },
        stop() { stopped = true; link.stop(); if (wake) wake(); },
    };
}

/* ---------------- the screens ---------------- */
function startUi(ctx, eng) {
    const { ui, settings } = ctx;
    const F = C.fmt;
    const pages = () => ['live', 'curve', 'log', 'phone'].concat(settings.get('diagPage') ? ['diag'] : []);
    const pg = U.pager(ctx, pages, NAMES, render);
    const tU = () => (settings.get('tempUnit') === 'f' ? '°F' : '°C');
    const T = (c) => C.temp(c, settings.get('tempUnit'));
    const fmtT = (c) => U.num(T(c), 0, tU());
    const cost = (s) => {
        const price = settings.get(s.kind === 'DC' ? 'priceDc' : 'priceAc');
        return isNum(s.kwh) && price > 0 ? s.kwh * LOSS[s.kind] * price : null;
    };
    let selected = null, lastDemo = null;
    let rekeyUntil = 0, codeUntil = 0, sendUntil = 0;
    const hideCode = () => { rekeyUntil = 0; codeUntil = 0; };
    if (ui.onVisible) ui.onVisible((name, on) => {
        if (name === 'MAIN') { eng.setVisible(on); if (!on) hideCode(); }
    });
    if (ui.isVisible && ui.isVisible('MAIN')) eng.setVisible(true);
    settings.onChange((k) => { if (k === 'live') hideCode(); });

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
        const title = o ? kind + '-Ladung' : isNum(soc) ? 'Akku' : 'Ladestand';
        const r = U.panel(cv, t, pc[0], title);
        if (fresh && !isNum(soc)) U.heading(cv, t, r, 'Ladestand fehlt', t.warn);
        else if (fresh) U.heading(cv, t, r, (fallback ? 'Ersatzwert  ·  ' : '') + fresh[0], fallback || fresh[1] ? t.warn : t.dim);
        else if (o) U.heading(cv, t, r, 'Seit ' + C.when(o.t0) + ' Uhr');
        const side = U.dial(cv, t, r, { min: 0, max: 100, value: soc, text: F(soc, 1), unit: '%', label: fallback ? 'BMS-Ladestand' : 'Ladestand',
            mark: target, color: fallback ? t.warn : o ? U.GO : t.link, detail: 'Ziel ' + target + ' %' });
        const x = side.x, w = side.w, y = r.y;
        let fc = null;
        if (o) {
            if (isNum(kw) && isNum(onCurve)) {
                fc = D.forecast(onCurve, cT, kw, { battery: settings.get('battery'), usable: n.energy && n.energy.cap, grid: v.st.grid, peak: o.peak, ac: kind === 'AC' });
            }
            const eta = D.minutesTo(fc, target), reached = isNum(onCurve) && onCurve >= target;
            cv.text('Ladeleistung', x, y + 100, 26, t.dim);
            U.big(cv, t, x, y + 185, w, isNum(kw) ? F(Math.max(0, kw), kind === 'AC' ? 1 : 0) : '--', 'kW', 94, U.GO);
            const end = isNum(eta) && !reached ? '  ·  ca. ' + C.when(Date.now() + eta * 60000) + ' Uhr' : '';
            U.text(cv, 'Bis ' + target + ' %' + end, x, y + 246, w, 26, t.dim);
            U.text(cv, reached ? 'Ziel erreicht' : isNum(eta) ? U.minutes(eta) : 'Keine Prognose', x, y + 315, w, 64, reached ? U.GO : t.text, U.bold);
            const peakLabel = isNum(o.peakSoc) ? 'Spitze bei ' + F(o.peakSoc, 0) + ' %' : 'Spitze';
            U.stats(cv, t, r, [['Geladen', U.num(o.kwh, 1, 'kWh')], ['Dauer', C.dur(o.t1 - o.t0)], ['Zellen', cells], [peakLabel, U.num(o.peak, 0, 'kW')]]);
        } else {
            const energy = n.energy || {};
            U.text(cv, !v.link ? 'Keine Verbindung' : !isNum(soc) ? 'Warte auf Daten' : 'Lädt nicht', x, y + 126, w, 39, isNum(soc) ? t.text : t.warn, U.bold);
            U.text(cv, isNum(kw) ? 'Akku ' + U.flow(kw) : 'Akkuleistung unbekannt', x, y + 177, w, 27, t.dim);
            if (last) U.action(cv, t, x, y + 232, Math.min(290, w), 'Letzte Ladung', 'last', () => show(last), null, 'right');
            else U.text(cv, 'Aufzeichnung ab Ladestart', x, y + 253, w, 26, t.link);
            U.stats(cv, t, r, [['Im Akku', U.num(energy.stored, 1, 'kWh')], ['Nutzbar', U.num(energy.cap, 1, 'kWh')], ['Zellen', cells]]);
        }
        pg.command('BTN_ACT', last ? 'Letzte Ladung' : 'Kurve', () => show(last));
        pg.command('BTN_PIN', 'Ladungen', showLog);

        const s = o ? Object.assign({}, o, { kind }) : last;
        const q = U.panel(cv, t, pc[1], o ? 'Ladeverlauf' : s ? 'Letzte Ladung' : 'Ladekurve');
        if (!s) {
            U.note(cv, t, q.x, q.y + 48, q.w, q.h - 48, !v.link
                ? 'Noch keine Batteriedaten\nBei fehlenden Werten die Diagnose in den Einstellungen öffnen.'
                : 'Noch keine Ladung\nDie Kurve entsteht automatisch beim Laden.');
            return;
        }
        const ref = comparison(v, s), own = curvePts(s), prev = curvePts(ref);
        const rest = fc ? fc.map((p) => [p[1], p[2]]) : [];
        const point = isNum(kw) && isNum(onCurve) && o ? [onCurve, Math.max(0, kw), U.GO] : null;
        if (point) own.push(point);
        U.heading(cv, t, q, o ? 'Start bei ' + U.num(o.soc0, 1, '%') : s.kind + '  ·  ' + C.when(s.t0));
        U.legend(cv, t, q.x + 24, q.y + 91, q.w - 52, [['Leistung (kW)', U.GO], ref && ['Referenz ' + C.when(ref.t0), t.dim], rest.length > 1 && ['Prognose', t.link, true]]);
        const scale = powerScale(own.concat(prev, rest));
        const ch = U.chart(cv, t, q.x + 16, q.y + 102, q.w - 32, q.h - 122, Object.assign(scale, {
            xMin: 0, xMax: 100, xStep: 10, xFmt: (v) => v + ' %', cursor: point,
            series: [{ pts: prev, color: t.dim, width: 2.5 }, { pts: rest, color: t.link, dash: true, width: 3.5 },
                { pts: own, color: U.GO, width: 4, fill: 0.14 }], empty: 'Warte auf den Ladestand',
        }));
        if (o) {
            const xx = ch.X(target);
            cv.fillRect(xx - 1, ch.py, 2, ch.ph, U.withAlpha(t.text, 0.48));
            cv.text('Ziel', xx - 9, ch.py + 23, 21, t.text, U.boldRight);
        }
    }


    function drawCurve(cv, t, v) {
        const list = v.st.sessions.slice().reverse(), index = position(list), s = list[index];
        if (!s) {
            const e = U.panel(cv, t, null, 'Gespeicherte Ladungen');
            U.note(cv, t, e.x, e.y, e.w, e.h, 'Noch keine abgeschlossene Ladung\nDie aktuelle Ladekurve findest du unter "Jetzt".');
            pg.command('BTN_ACT', 'Jetzt', () => pg.turn(0));
            pg.command('BTN_PIN', 'Ladungen', showLog);
            return;
        }
        pg.reveal('log', index);
        const pc = U.cols(cv, [[668, 2], [860, 3]]);
        const r = U.panel(cv, t, pc[0], s.kind + '  ·  ' + C.when(s.t0));
        U.heading(cv, t, r, (index + 1) + ' von ' + list.length);
        const ref = comparison(v, s), c = cost(s), sp = span(s), refMin = sp && ref ? between(ref, sp.a, sp.b) : null;
        const pinned = s.id === v.st.pinned;
        const pin = () => { eng.pin(s.id); return render(); };
        const toggle = pinned ? 'Referenz lösen' : 'Als Referenz';
        const rows = [
            ['Ladestand', F(s.soc0, 1) + ' auf ' + F(s.soc1, 1) + ' %'],
            ['Energie', U.num(s.kwh, 1, 'kWh') + (isNum(c) ? '  ·  ca. ' + F(c, 2) + ' €' : '')],
            ['Dauer', C.dur(s.t1 - s.t0) + (s.partial ? '  ·  unvollständig' : ''), s.partial ? t.warn : null],
            ['Spitze / Mittel', F(s.peak, 0) + ' / ' + U.num(s.avg, 0, 'kW')],
            ['Zellen', fmtT(s.temp0) + ' auf ' + fmtT(s.temp1) + (isNum(s.tmax) ? '  ·  max. ' + fmtT(s.tmax) : '')],
            [sp ? sp.a + '–' + sp.b + ' %' : 'Vergleichszeit', sp ? C.dur(sp.min * 60000) + (isNum(refMin) ? '  ·  Ref. ' + C.dur(refMin * 60000) : '') : '--'],
            ['Verglichen mit', ref ? C.when(ref.t0) + (v.st.pinned === ref.id ? '  ·  gemerkt' : '  ·  automatisch') : 'Kein Vergleich', ref && t.link],
        ];
        rows.forEach((d, k) => U.row(cv, t, r.x + 28, r.w - 56, r.y + 98 + 44 * k, d[0], d[1], d[2]));
        const y = r.y + r.h - 74, bw = (r.w - 66) / 3;
        U.action(cv, t, r.x + 21, y, bw, 'Neuere', 'newer', index ? () => show(list[index - 1]) : null, null, 'left');
        U.action(cv, t, r.x + 33 + bw, y, bw, 'Ältere', 'older', index < list.length - 1 ? () => show(list[index + 1]) : null, null, 'right');
        U.action(cv, t, r.x + 45 + 2 * bw, y, bw, toggle, 'pin', pin, pinned ? t.warn : t.link);
        pg.command('BTN_ACT', index === list.length - 1 ? 'Neueste Ladung' : 'Ältere Ladung', () => show(list[(index + 1) % list.length]));
        pg.command('BTN_PIN', toggle, pin);

        const q = U.panel(cv, t, pc[1], 'Leistung (kW)');
        U.legend(cv, t, q.x + 230, q.y + 46, q.w - 258, [[pinned ? 'Als Referenz gemerkt' : 'Auswahl', U.GO], ref && ['Vergleich', t.link]]);
        const own = curvePts(s), prev = curvePts(ref), both = own.concat(prev);
        const charges = both.map((p) => p[0]);
        const lo = both.length ? Math.max(0, Math.floor(Math.min.apply(null, charges) / 10) * 10) : 0;
        const hi = both.length ? Math.min(100, Math.ceil(Math.max.apply(null, charges) / 10) * 10) : 100;
        const axes = { xMin: hi > lo ? lo : 0, xMax: hi > lo ? hi : 100, xStep: 10, xFmt: (v) => v + ' %' };
        U.chart(cv, t, q.x + 16, q.y + 64, q.w - 32, 194, Object.assign(powerScale(both), axes, {
            series: [{ pts: prev, color: t.link, width: 2.5 }, { pts: own, color: U.GO, width: 4, fill: 0.14 }], empty: 'Keine Leistungskurve',
        }));
        const temps = (a) => ((a && a.points) || []).filter((p) => isNum(p[1]) && isNum(p[3])).map((p) => [p[1], T(p[3])]);
        const tp = temps(s), tr = temps(ref), all = tp.concat(tr).map((p) => p[1]);
        const tl = all.length ? Math.floor(Math.min.apply(null, all) / 5) * 5 : 0;
        const th = all.length ? Math.ceil(Math.max.apply(null, all) / 5) * 5 + 5 : 40;
        cv.text('Zelltemperatur (' + tU() + ')', q.x + 28, q.y + 293, 27, t.text, U.bold);
        U.legend(cv, t, q.x + 285, q.y + 293, q.w - 313, [['Auswahl', t.warn], tr.length && ['Vergleich', t.link]]);
        U.chart(cv, t, q.x + 16, q.y + 303, q.w - 32, q.h - 313, Object.assign({}, axes, {
            yMin: tl, yMax: th, yStep: G.niceStep(th - tl, 3),
            series: [{ pts: tr, color: t.link, width: 2.5 }, { pts: tp, color: t.warn, width: 3.5 }], empty: 'Keine Zelltemperatur',
        }));
    }

    function drawLog(cv, t, v) {
        const list = v.st.sessions.slice().reverse(), index = position(list);
        const total = list.reduce((a, s) => a + (s.kwh || 0), 0);
        const money = list.reduce((a, s) => a + (cost(s) || 0), 0);
        const title = list.length ? list.length + (list.length === 1 ? ' Ladung' : ' Ladungen') + '  ·  ' + F(total, 1) + ' kWh'
            + (money > 0 ? '  ·  ca. ' + F(money, 2) + ' €' : '') : 'Ladungen';
        const wide = U.span(cv).more >= 300;
        const columns = [['Beginn', 202], ['Typ', 76], ['Ladestand', 170], ['Dauer', 142], ['Energie', 153], ['Spitze', 137],
            ['Mittel', 132], ['Ladezeit', 236]].concat(wide ? [['Zellen', 188]] : [], [['Kosten', 146]]);
        U.history(cv, t, pg, title, columns, list, (s) => {
            const sp = span(s), c = cost(s), pinned = v.st.pinned === s.id;
            return [{ text: (pinned ? 'Ref. ' : '') + C.when(s.t0), color: pinned ? t.link : null }, { text: s.kind, color: s.kind === 'DC' ? U.GO : null },
                F(s.soc0, 0) + ' auf ' + F(s.soc1, 0) + ' %', { text: C.dur(s.t1 - s.t0), color: s.partial ? t.warn : null },
                { text: U.num(s.kwh, 1, 'kWh'), bold: true }, U.num(s.peak, 0, 'kW'), U.num(s.avg, 0, 'kW'),
                sp ? sp.a + '–' + sp.b + ' %  ·  ' + C.dur(sp.min * 60000) : '--']
                .concat(wide ? [fmtT(s.temp0) + ' auf ' + fmtT(s.temp1)] : [], [U.num(c, 2, '€')]);
        }, { selected: index, select: show, empty: 'Noch keine abgeschlossene Ladung\nDie Liste füllt sich nach dem Laden automatisch.' });
        pg.command('BTN_ACT', 'Nächste Ladung', () => {
            if (!list.length) return pg.turn(0);
            const next = (index + 1) % list.length;
            selected = list[next].id;
            pg.reveal('log', next);
            return render();
        });
        pg.command('BTN_PIN', 'Kurve öffnen', () => show(list[index]));
    }


    /** The code contains the pairing secret. Show it on request, for at most a minute. */
    function drawPhone(cv, t, v) {
        const L = eng.link, ls = L.status(), now = Date.now();
        const pc = U.cols(cv, [[868, 2], [660, 1]]);
        const r = U.panel(cv, t, pc[0], 'Live auf iPhone und Apple Watch');
        const q = U.panel(cv, t, pc[1], 'iPhone koppeln');
        if (!ls.configured || !settings.get('live')) {
            hideCode();
            const steps = ls.configured ? [
                'In den Einstellungen "iPhone und Apple Watch" öffnen', '"Live auf iPhone und Apple Watch" einschalten', 'Den Store mit dem Internet verbinden',
            ] : ['Relay im Projekt einrichten', 'Adresse unter config.live.relay eintragen', 'Ladekurve im Store aktualisieren'];
            U.heading(cv, t, r, ls.configured ? 'Aus' : 'Relay fehlt', t.warn);
            steps.forEach((s, i) => {
                const y = r.y + 144 + i * 95;
                cv.circle(r.x + 59, y - 10, 28, U.withAlpha(t.link, 0.18));
                cv.text(String(i + 1), r.x + 59, y, 29, t.link, U.boldCenter);
                U.text(cv, s, r.x + 112, y, r.w - 144, 30, t.text);
            });
            U.note(cv, t, q.x, q.y + 54, q.w, q.h - 54, 'QR-Code noch nicht verfügbar\nSobald Live aktiv ist, kannst du hier\nden Code zum Koppeln anzeigen.');
            pg.command('BTN_ACT', 'Jetzt', () => pg.turn(0));
            pg.command('BTN_PIN', 'Ladungen', showLog);
            return;
        }
        const armed = now < rekeyUntil, visible = now < codeUntil;
        const showCode = () => { codeUntil = Date.now() + 60000; return render(); };
        const rekey = () => {
            if (Date.now() < rekeyUntil) { rekeyUntil = 0; eng.liveRekey(); return showCode(); }
            rekeyUntil = Date.now() + 8000;
            return render();
        };
        const send = () => { rekeyUntil = 0; eng.liveSend(); sendUntil = Date.now() + 3000; return render(); };
        const toggle = () => { if (!visible) return showCode(); hideCode(); return render(); };
        const status = v.demo ? 'Demo · kein Versand' : ls.uplink !== 'online' ? 'Kein Internet' : ls.lastError ? 'Sendefehler' : 'Verbunden';
        U.heading(cv, t, r, status, !v.demo && ls.uplink === 'online' && !ls.lastError ? U.GO : t.warn);
        const tls = { system: 'HTTPS geprüft', roots: 'HTTPS geprüft', insecure: 'Zertifikat ungeprüft' };
        const rows = [
            ['Relay', ls.relayHost],
            ['Zuletzt gesendet', ls.lastOk ? C.when(ls.lastOk) : 'Noch nichts'],
            ['Gesendet', ls.sent + (ls.queued ? '  ·  ausstehend ' + ls.queued : '')],
            ['Intervall', v.open ? 'Alle ' + settings.get('liveEvery') + ' s' : 'Alle 5 Minuten'],
            ['Verbindung', ls.tls ? tls[ls.tls] : '--', ls.tls === 'insecure' ? t.warn : null],
        ];
        rows.forEach((d, k) => U.row(cv, t, r.x + 28, r.w - 56, r.y + 102 + 45 * k, d[0], d[1], d[2]));
        const msg = armed ? 'Bisherige Kopplung wird ungültig. Erneut tippen zum Bestätigen.'
            : ls.lastError || 'Ende-zu-Ende verschlüsselt';
        U.text(cv, msg, r.x + 28, r.y + 350, r.w - 56, 23, armed || ls.lastError ? t.warn : t.dim);
        const label = armed ? 'Neu koppeln bestätigen' : 'Neu koppeln';
        U.action(cv, t, r.x + 26, r.y + r.h - 79, 295, label, 'rekey', rekey, armed ? t.crit : t.warn);
        if (!v.demo) U.action(cv, t, r.x + 340, r.y + r.h - 79, 250, now < sendUntil ? 'Angefordert' : 'Jetzt senden', 'send', send);
        if (visible) {
            U.heading(cv, t, q, 'Mit Kamera scannen  ·  ' + Math.ceil((codeUntil - now) / 1000) + ' s', t.dim, q.w - 265);
            U.qr(cv, q.x + (q.w - 320) / 2, q.y + 64, 320, L.pairUrl(), true);
        } else {
            U.note(cv, t, q.x, q.y + 55, q.w, q.h - 150, 'Mit der iPhone-Kamera scannen\nDen Code in "i4 Laden" öffnen.\nWer ihn scannt, kann deine Ladung verfolgen.');
        }
        U.action(cv, t, q.x + (q.w - 300) / 2, q.y + q.h - 72, 300, visible ? 'Code ausblenden' : 'QR-Code anzeigen', 'code', toggle);
        pg.command('BTN_ACT', visible ? label : 'QR-Code anzeigen', visible ? rekey : showCode);
        pg.command('BTN_PIN', v.demo ? 'Jetzt' : 'Jetzt senden', v.demo ? () => pg.turn(0) : send);
    }

    function render() {
        const p = pg.page();
        if (eng.drawn) eng.drawn(p === 'diag' && !ctx.display.sheet);
        const t = U.theme(ctx.theme()), cv = ctx.canvas(W, H).clear(t.bg), v = eng.view();
        if (lastDemo !== v.demo) { selected = null; pg.seek('log', 0); lastDemo = v.demo; }
        if (p !== 'phone' || ctx.display.sheet) hideCode();
        if (p === 'live') drawLive(cv, t, v);
        else if (p === 'curve') drawCurve(cv, t, v);
        else if (p === 'log') drawLog(cv, t, v);
        else if (p === 'phone') drawPhone(cv, t, v);
        else {
            const n = v.now, e = n.energy;
            let level = U.num(n.soc, 2, '%');
            if (e) level += '  ·  ' + F(e.stored, 2) + ' von ' + F(e.cap, 2) + ' kWh';
            if (isNum(n.bms)) level += '  ·  BMS ' + U.num(n.bms, 2, '%');
            else if (n.socSource === 'bms') level += '  ·  BMS-Ersatzwert';
            U.diagPage(cv, t, pg, eng.hv, eng.live, [['Gelernte Felder', String(Object.keys(v.st.grid || {}).length)], ['Tempo', U.num(eng.live.speed, 1, 'km/h')],
                ['Fahrzeugzustand', (eng.live.cond == null ? '--' : String(eng.live.cond)) + (v.left ? '  (abgestellt, ohne Bildschirm 10 min gelesen)' : '')],
                ['Akku jetzt', U.flow(v.now && isNum(v.now.kwIn) ? v.now.kwIn : null) + (v.now && isNum(v.now.v) ? '   ' + F(v.now.v, 1) + ' V  ' + F(v.now.a, 2) + ' A' : '')],
                ['Ladestand jetzt', level], ['Zuletzt gelesen', U.fresh(v) ? U.fresh(v)[0] : '--']]);
            pg.command('BTN_PIN', 'Jetzt', () => pg.turn(0));
        }
        const charging = v.open && isNum(v.now.kwIn) && v.now.kwIn > 0.4 && Date.now() - v.now.t < 30000;
        pg.header(cv, t, U.badges(v, charging && { text: 'Lädt', color: U.GO }));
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
