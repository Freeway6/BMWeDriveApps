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
const { ChargeTracker, between, span, reference } = require('./ev_charge');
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
    const now = { kwIn: null, v: null, a: null, soc: null, temp: null, energy: null, t: 0, socT: 0 };
    let visible = false, drawnT = 0, stopped = false, leftSince = 0, lastIdle = 0, lastSoc = 0, lastTemp = 0, lastEnergy = 0, resumed = false, gridDirty = false;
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

    async function read(open) {
        const p = await hv.power(true, open ? 6000 : 0), t = Date.now();
        if (p) {
            const s = hv.learnSign(p, live.speed);
            if (s) { st.sign = s; store.save(true); }
            now.kwIn = -p.kw; now.v = p.v; now.a = p.a; now.t = t;
        }
        // the charge level: every read while the screen is up or no charge goes on, else every 10 s
        if (!open || shown() || t - lastSoc > 10000) { const s = await hv.value('soc'); if (s !== null) { now.soc = s; now.socT = Date.now(); lastSoc = t; } }
        if (t - lastTemp > (open ? 20000 : 60000)) { const g = await hv.group('temp'); if (g) { now.temp = g; lastTemp = t; } }
        if (!now.energy || t - lastEnergy > (open ? 60000 : 300000)) { const e = await hv.group('energy'); if (e) { now.energy = e; lastEnergy = t; } }
        // the current's direction from the charge level going up or down (an AC charge, the car's own draw): vote()
        // above learns it only from a DC charge or a long drive, and a wrong one hides every AC charge
        if (p) {
            const s = hv.learnTrend(p, now.soc, now.energy && now.energy.cap, t);
            if (s) { st.sign = s; store.save(true); now.kwIn = -p.kw; }
        }
        if (!resumed && now.soc !== null) {
            resumed = true;
            if (tracker.resume(t, now.soc)) log.info('a charge the head unit slept through: closed at ' + G.fmt(now.soc, 1) + ' %');
        }
        if (!p) return;
        const T = cellT();
        const ev = tracker.sample({ t, kwIn: now.kwIn, soc: now.soc, cellT: T, cellTmax: now.temp && now.temp.max, speed: live.speed,
            stored: now.energy && now.energy.stored });
        const o = tracker.open;
        if (ev === 'start' && o) {
            const odo = await hv.value('odo'), dc = await hv.value('dcPlug');
            if (odo !== null) o.odo = odo;
            if (dc === 1) o.dc = true;
        }
        if (o && now.kwIn > 15 && isNum(now.soc) && isNum(T) && M.learn(st.grid, now.soc, T, now.kwIn)) gridDirty = true;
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
        const v = { st, open: st.open, now, cellT: cellT(), link: hv.available }, o = st.open;
        if (liveNow || t - liveStateAt >= (o ? Math.max(5, settings.get('liveEvery') || 15) * 1000 : IDLE_LIVE_MS)) {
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
        liveNow = false;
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
    const demoOn = () => settings.get('demo') === 'on' || (settings.get('demo') === 'auto' && !hv.available && !now.t);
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
        drawn() { const was = shown(); drawnT = Date.now(); if (!was && wake) wake(); },
        shown,
        /** Live: send the state and curve now (button), a new pairing (button, twice). */
        liveSend() { liveNow = true; liveCurveKey = ''; if (wake) wake(); },
        liveRekey() { link.rekey(); liveNow = true; liveCurveKey = ''; if (wake) wake(); },
        /** What the screens show: the real recorder's, or the demo's. */
        view() {
            if (demoOn()) { if (!demo) demoTick(); return { demo: true, st: demo.st, open: demo.st.open, now: demo.now, link: true }; }
            return { demo: false, st, open: st.open, now, link: hv.available, cellT: cellT(), left: !!leftSince, readT: hv.lastOk };
        },
        pin(id) { const s = demoOn() && demo ? demo.st : st; s.pinned = s.pinned === id ? null : id; store.save(true); },
        stop() { stopped = true; link.stop(); if (wake) wake(); },
    };
}

/* ---------------- the screens ---------------- */
function startUi(ctx, eng) {
    const { ui, settings } = ctx;
    const F = C.fmt;
    let sel = 0;              // the charge shown on Curve and marked on Charges: 0 = the newest
    let scroll = 0;
    const pages = () => ['live', 'curve', 'log', 'phone'].concat(settings.get('diagPage') ? ['diag'] : []);
    let rekeyArmed = 0;           // iPhone page: "Neu koppeln" pressed once, waiting for the second press
    const pg = U.pager(ctx, pages, NAMES, () => { labels(); return render(); });
    const sessions = (v) => v.st.sessions.slice().reverse();          // newest first
    const tU = () => (settings.get('tempUnit') === 'f' ? '°F' : '°C');
    const T = (c) => C.temp(c, settings.get('tempUnit'));
    const fmtT = (c) => (isNum(c) ? F(T(c), 0) + ' ' + tU() : '--');
    const price = (s) => (s.kind === 'DC' ? settings.get('priceDc') : settings.get('priceAc'));
    const cost = (s) => (isNum(s.kwh) && price(s) > 0 ? s.kwh * LOSS[s.kind] * price(s) : null);

    let actText = '', pinText = '';
    function labels() {
        const p = pg.page(), v = eng.view(), list = sessions(v), s = list[sel];
        const armed = Date.now() - rekeyArmed < 8000;
        const a = p === 'phone' ? (armed ? 'Wirklich neu koppeln?' : 'Neu koppeln') : p === 'live' ? 'Letzte Ladung zeigen' : 'Nächste Ladung';
        const b = p === 'phone' ? 'Jetzt senden' : s && v.st.pinned === s.id ? 'Referenz lösen' : 'Als Referenz merken';
        if (a !== actText) { actText = a; ui.text('BTN_ACT', a); }
        if (b !== pinText) { pinText = b; ui.text('BTN_PIN', b); }
    }
    ui.onClick('BTN_ACT', () => {
        const n = sessions(eng.view()).length;
        if (pg.page() === 'phone') {
            // a new key and channel: the paired iPhone has to scan the new code
            if (Date.now() - rekeyArmed < 8000) { rekeyArmed = 0; eng.liveRekey(); } else rekeyArmed = Date.now();
            labels();
            return render();
        }
        if (pg.page() === 'live') { sel = 0; return pg.turn(1); }
        if (n) sel = (sel + 1) % n;
        labels();
        return render();
    });
    ui.onClick('BTN_PIN', () => {
        if (pg.page() === 'phone') { eng.liveSend(); return render(); }
        const s = sessions(eng.view())[sel];
        if (s) eng.pin(s.id);
        labels();
        return render();
    });
    ctx.onScroll((dy) => {
        if (pg.page() !== 'log') return false;
        const n = sessions(eng.view()).length, before = sel;
        sel = G.clamp(sel + (dy > 0 ? 1 : -1), 0, Math.max(0, n - 1));
        return sel !== before;
    });
    if (ui.onVisible) ui.onVisible((name, on) => { if (name === 'MAIN') eng.setVisible(on); });
    if (ui.isVisible && ui.isVisible('MAIN')) eng.setVisible(true);

    /** kW over charge level of a session: [[soc, kw], ...]. */
    const curvePts = (s) => (s && s.points ? s.points.filter((p) => isNum(p[1]) && isNum(p[2])).map((p) => [p[1], p[2]]) : []);
    const expected = (cellT, v, cap) => {
        const pts = [];
        for (let q = 0; q <= 100; q += 2) pts.push([q, M.expectKw(q, cellT, { battery: settings.get('battery'), grid: v.st.grid, charger: cap })]);
        return pts;
    };
    const yMax = (list) => Math.max(100, Math.ceil(Math.max.apply(null, [0].concat(list.map((p) => p[1]))) / 50) * 50 + 20);

    function legend(cv, t, x, y, items) {
        let xx = x;
        items.forEach((it) => {
            if (!it) return;
            cv.fillRect(xx, y - 8, 26, it.dash ? 2 : 4, it.color);
            xx += 34 + cv.text(it.text, xx + 34, y, 18, t.dim);
            xx += 28;
        });
    }

    function drawLive(cv, t, v) {
        const o = v.open, n = v.now || {}, list = sessions(v);
        const pc = U.cols(cv, [[640, 1], [888, 3]]);
        const r = G.panel(cv, t, pc[0].x, 44, pc[0].w, 468, 'Jetzt');
        const target = Number(settings.get('target'));
        const charging = !!o;
        const state = !v.link ? ['NOCH KEINE DIAGNOSEVERBINDUNG', t.warn] : charging ? ['LÄDT  ' + (o.dc || o.peak > 11.5 ? 'DC' : 'AC'), U.GO] : ['LÄDT NICHT', t.dim];
        U.tag(cv, t, r.x + 24, r.y + 92, state[0], state[1], 24);
        // how fresh the values are: read every few seconds while this shows, so an old one means no answers
        const fresh = U.fresh(v);
        if (fresh) cv.text(fresh[0], r.x + r.w - 24, r.y + 92, 20, fresh[1] ? t.warn : t.dim, { align: 'right' });
        const cT = isNum(v.cellT) ? v.cellT : n.temp && n.temp.min;
        if (charging) {
            // the power: a reading older than 30 s is no "now" (the corner says how old the values are)
            const kwNow = isNum(n.kwIn) && Date.now() - (n.t || 0) < 30000 ? n.kwIn : null;
            U.big(cv, t, r.x + 24, r.y + 236, isNum(kwNow) ? F(Math.max(0, kwNow), 0) : '--', 'kW', 150, t.text);
            const el = o.t1 - o.t0;
            const peak = o.peak || 0, socNow = isNum(n.soc) ? n.soc : o.soc1;
            // the time left: the same forecast the iPhone gets (lib/ev_livedoc.js): DC along the expected curve scaled to
            // how this charge goes now, no more than its peak so far (the station); AC at the power now
            let eta = null;
            if (isNum(socNow) && socNow < target && isNum(kwNow)) {
                const fc = D.forecast(socNow, cT, Math.max(0, kwNow), { battery: settings.get('battery'), grid: v.st.grid, peak, ac: !(o.dc || o.peak > 11.5) });
                eta = D.minutesTo(fc, target);
            }
            const rows = [
                ['Ladestand', F(socNow, 1) + ' %   von ' + F(o.soc0, 1) + ' %'],
                ['Geladen', F(o.kwh, 1) + ' kWh   ' + C.dur(el)],
                ['Zellen', isNum(cT) ? fmtT(cT) + (n.temp && isNum(n.temp.max) ? ' - ' + fmtT(n.temp.max) : '') : '--'],
                ['Bis ' + target + ' %', socNow >= target ? 'erreicht' : isNum(eta) ? 'etwa ' + C.dur(eta * 60000) + '  (' + C.when(Date.now() + eta * 60000) + ')' : '--'],
                ['Spitze', F(peak, 0) + ' kW bei ' + F(o.peakSoc, 0) + ' %'],
            ];
            rows.forEach((x, i) => U.row(cv, t, r.x + 24, r.w - 48, r.y + 290 + i * 38, x[0], x[1]));
        } else {
            U.big(cv, t, r.x + 24, r.y + 236, isNum(n.soc) ? F(n.soc, 1) : '--', '%', 150, t.text);
            const last = list[0];
            const rows = [
                // what the battery does now, also without a charge: power in or out (live)
                ['Akku jetzt', U.flow(isNum(n.kwIn) && Date.now() - n.t < 30000 ? n.kwIn : null)],
                ['Energie im Akku', n.energy && isNum(n.energy.stored) ? F(n.energy.stored, 1) + ' von ' + F(n.energy.cap, 1) + ' kWh' : '--'],
                ['Zellen', isNum(cT) ? fmtT(cT) + (n.temp && isNum(n.temp.max) ? ' - ' + fmtT(n.temp.max) : '') : '--'],
                ['Letzte Ladung', last ? C.when(last.t0) + '   ' + last.kind + ' ' + F(last.soc0, 0) + ' -> ' + F(last.soc1, 0) + ' %' : 'noch keine'],
                ['', v.link ? 'Einstecken: Die Ladung wird von selbst aufgezeichnet' : 'Warte auf das Batteriesteuergerät'],
            ];
            rows.forEach((x, i) => U.row(cv, t, r.x + 24, r.w - 48, r.y + 290 + i * 38, x[0], x[1], i === 4 ? t.dim : null));
        }
        // the curve: this charge (or the last), its reference, and what the model expects at the cells' temperature now
        // a charge going on has no kind yet, only its dc flag (reference() compares kinds)
        const s = o ? Object.assign({}, o, { points: o.points, kind: o.dc || o.peak > 11.5 ? 'DC' : 'AC' }) : list[0];
        const ref = reference(v.st.sessions, s, v.st.pinned);
        const rr = G.panel(cv, t, pc[1].x, 44, pc[1].w, 468, o ? 'Diese Ladung' : s ? 'Letzte Ladung  ' + C.when(s.t0) : 'Kurve');
        const own = curvePts(s), refPts = curvePts(ref), exp = expected(isNum(cT) ? cT : 25, v, null);
        U.chart(cv, t, rr.x + 16, rr.y + 70, rr.w - 32, rr.h - 92, {
            xMin: 0, xMax: 100, xStep: 10, yMin: 0, yMax: yMax(own.concat(refPts, exp)), xUnit: '%', yUnit: 'kW',
            series: [{ pts: exp, color: t.dim, width: 1.5, dash: true }, { pts: refPts, color: t.cold || '#5aa9ff', width: 2.5 },
                { pts: own, color: U.GO, width: 3.5, fill: 0.14 }],
            empty: 'Noch keine Ladung aufgezeichnet',
        });
        legend(cv, t, rr.x + 230, rr.y + 40, [{ text: o ? 'diese Ladung' : 'letzte', color: U.GO }, ref && { text: 'Referenz ' + C.when(ref.t0), color: t.cold || '#5aa9ff' },
            { text: 'erwartet bei ' + fmtT(isNum(cT) ? cT : 25), color: t.dim, dash: true }]);
    }

    function drawCurve(cv, t, v) {
        const list = sessions(v);
        if (sel >= list.length) sel = 0;
        const s = list[sel];
        const pc = U.cols(cv, [[560, 1], [968, 3]]);
        if (!s) {
            const e = U.wide(cv, t, 44, 468, 'Kurve');
            U.note(cv, t, e.x, e.y, e.w, e.h, 'Noch keine Ladung aufgezeichnet.\nEinstecken und die Headunit an lassen:\nDie Ladung wird von selbst aufgezeichnet.');
            return;
        }
        const r = G.panel(cv, t, pc[0].x, 44, pc[0].w, 468, sel === 0 ? 'Neueste Ladung' : 'Ladung ' + (sel + 1) + ' von ' + list.length);
        const ref = reference(v.st.sessions, s, v.st.pinned);
        const c = cost(s), sp = span(s), rsp = ref ? span(ref) : null;
        // the reference over the same span, when it has it
        const refMin = sp && ref ? between(ref, sp.a, sp.b) : null;
        const rows = [
            ['Wann', C.when(s.t0) + '   ' + C.dur(s.t1 - s.t0)],
            ['Art', s.kind + (s.partial ? '  (Headunit schlief, teilweise)' : '')],
            ['Ladestand', F(s.soc0, 1) + ' -> ' + F(s.soc1, 1) + ' %'],
            ['Energie', F(s.kwh, 1) + ' kWh' + (isNum(c) ? '   etwa ' + F(c, 2) + ' €' : '')],
            ['Spitze / Mittel', F(s.peak, 0) + ' / ' + F(s.avg, 0) + ' kW'],
            [sp ? sp.a + ' -> ' + sp.b + ' %' : 'Zeit je Spanne', sp && isNum(sp.min) ? F(sp.min, 0) + ' min' + (isNum(refMin) ? '   Referenz ' + F(refMin, 0) + ' min' : '') : '--'],
            ['Zellen', fmtT(s.temp0) + ' -> ' + fmtT(s.temp1) + (isNum(s.tmax) ? '  (max. ' + fmtT(s.tmax) + ')' : '')],
            ['Referenz', ref ? C.when(ref.t0) + (v.st.pinned === ref.id ? ' (gemerkt)' : '') + (rsp && isNum(rsp.min) ? '   ' + rsp.a + '-' + rsp.b + ' %: ' + F(rsp.min, 0) + ' min' : '') : 'keine'],
        ];
        rows.forEach((x, i) => U.row(cv, t, r.x + 24, r.w - 48, r.y + 92 + i * 46, x[0], x[1], x[0] === 'Referenz' && ref ? t.cold : null));
        const rr = G.panel(cv, t, pc[1].x, 44, pc[1].w, 468, 'Leistung und Zelltemperatur');
        const own = curvePts(s), refPts = curvePts(ref);
        const lo = Math.max(0, Math.floor(Math.min(s.soc0, ref ? ref.soc0 : 100) / 10) * 10), hi = Math.min(100, Math.ceil(Math.max(s.soc1, ref ? ref.soc1 : 0) / 10) * 10);
        const xMin = hi - lo >= 20 ? lo : 0, xMax = hi - lo >= 20 ? hi : 100;
        U.chart(cv, t, rr.x + 16, rr.y + 60, rr.w - 32, 258, {
            xMin, xMax, xStep: 10, yMin: 0, yMax: yMax(own.concat(refPts)), xUnit: '%', yUnit: 'kW',
            series: [{ pts: refPts, color: t.cold || '#5aa9ff', width: 2.5 }, { pts: own, color: U.GO, width: 3.5, fill: 0.14 }],
        });
        const temps = (x) => (x && x.points ? x.points.filter((p) => isNum(p[1]) && isNum(p[3])).map((p) => [p[1], T(p[3])]) : []);
        const tp = temps(s), tr = temps(ref), all = tp.concat(tr).map((p) => p[1]);
        const tl = all.length ? Math.floor(Math.min.apply(null, all) / 5) * 5 : 0, th = all.length ? Math.ceil(Math.max.apply(null, all) / 5) * 5 + 5 : 40;
        U.chart(cv, t, rr.x + 16, rr.y + 322, rr.w - 32, 136, {
            xMin, xMax, xStep: 10, yMin: tl, yMax: Math.max(th, tl + 10), yStep: 10, xUnit: '%', yUnit: tU(),
            series: [{ pts: tr, color: t.cold || '#5aa9ff', width: 2 }, { pts: tp, color: t.warn, width: 2.5 }],
        });
        legend(cv, t, rr.x + 470, rr.y + 40, [{ text: 'diese Ladung', color: U.GO }, ref && { text: 'Referenz', color: t.cold || '#5aa9ff' }, { text: 'Zellen', color: t.warn }]);
    }

    function drawLog(cv, t, v) {
        const list = sessions(v);
        const total = list.reduce((a, s) => a + (s.kwh || 0), 0), money = list.reduce((a, s) => a + (cost(s) || 0), 0);
        const r = U.wide(cv, t, 44, 468, list.length ? list.length + ' Ladungen   ' + F(total, 0) + ' kWh   etwa ' + F(money, 0) + ' €' : 'Ladungen');
        if (!list.length) { U.note(cv, t, r.x, r.y, r.w, r.h, 'Noch keine Ladung aufgezeichnet'); return; }
        const rows = Math.floor((r.h - 100) / 40);
        if (sel >= list.length) sel = 0;
        scroll = G.clamp(sel - Math.floor(rows / 2), 0, Math.max(0, list.length - rows));
        const y0 = r.y + 64;
        const shown = list.slice(scroll, scroll + rows);
        cv.roundRect(r.x + 12, y0 + 30 + (sel - scroll) * 40, r.w - 24, 40, 6, U.withAlpha(t.sel || t.accent, 0.22));
        // a wider screen (iDrive 8): each charge's duration too
        const long = U.span(cv).more >= 300;
        const columns = [{ label: 'Wann', w: 190 }, { label: 'Art', w: 80 }, { label: 'Ladestand', w: 170 }].concat(long ? [{ label: 'Dauer', w: 140, align: 'right' }] : [],
            [{ label: 'Energie', w: 150, align: 'right' }, { label: 'Spitze', w: 130, align: 'right' }, { label: 'Mittel', w: 130, align: 'right' },
                { label: 'Zeit je Spanne', w: 220, align: 'right' }, { label: 'Zellen', w: 170, align: 'right' }, { label: 'Kosten', w: 150, align: 'right' }]);
        G.table(cv, t, r.x + 24, y0, r.w - 48, U.fit(columns, long ? 1644 : 1504, r.w - 48),
            shown.map((s) => {
                const m = span(s), c = cost(s), pinned = v.st.pinned === s.id;
                return [(pinned ? '* ' : '') + C.when(s.t0), { text: s.kind, color: s.kind === 'DC' ? U.GO : null }, F(s.soc0, 0) + ' -> ' + F(s.soc1, 0) + ' %']
                    .concat(long ? [C.dur(s.t1 - s.t0)] : [], [F(s.kwh, 1) + ' kWh', F(s.peak, 0) + ' kW', F(s.avg, 0) + ' kW',
                        m && isNum(m.min) ? m.a + '-' + m.b + ' %: ' + C.dur(m.min * 60000) : '--', fmtT(s.temp0) + ' -> ' + fmtT(s.temp1), isNum(c) ? F(c, 2) + ' €' : '--']);
            }), { rowH: 40, size: 22, stripe: true });
        cv.scroll = { y: y0 + 30 };
    }

    /** Live on the iPhone: what the link does, and the pairing code. */
    function drawPhone(cv, t, v) {
        const L = eng.link, ls = L.status();
        const pc = U.cols(cv, [[860, 2], [668, 1]]);
        const r = G.panel(cv, t, pc[0].x, 44, pc[0].w, 468, 'Live auf iPhone und Apple Watch');
        const q = G.panel(cv, t, pc[1].x, 44, pc[1].w, 468, 'Koppeln');
        if (!ls.configured) {
            U.note(cv, t, r.x, r.y, r.w, r.h, 'Noch kein Relay eingetragen.\nIm Repository: apps/i4ev_charge/app.json,\nconfig.live.relay (Anleitung: relay/README.md).');
            U.note(cv, t, q.x, q.y, q.w, q.h, 'Der Code erscheint, sobald\nein Relay eingetragen ist.');
            return;
        }
        if (!settings.get('live')) {
            U.note(cv, t, r.x, r.y, r.w, r.h, 'Aus.\nEinstellungen: "Live auf iPhone und Apple Watch" einschalten.\nInternet bekommt die App über das Uplink des Stores\n(LTE-Stick, Handy-Hotspot oder WLAN).');
            U.note(cv, t, q.x, q.y, q.w, q.h, 'Der Code erscheint,\nsobald Live eingeschaltet ist.');
            return;
        }
        const ago = (ms) => {
            if (!ms) return 'noch nie';
            const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
            return C.when(ms) + '  (vor ' + (sec < 60 ? sec + ' s' : C.dur(sec * 1000)) + ')';
        };
        const tls = { system: 'HTTPS, Zertifikat geprüft', roots: 'HTTPS, mit eigenen Stammzertifikaten geprüft', insecure: 'HTTPS ungeprüft, Inhalt verschlüsselt' };
        const rows = [
            ['Internet (Uplink)', ls.uplink === 'online' ? 'verbunden' : 'nicht verbunden', ls.uplink === 'online' ? U.GO : t.warn],
            ['Relay', ls.relayHost],
            ['Zuletzt gesendet', ago(ls.lastOk), ls.lastOk && Date.now() - ls.lastOk < 120000 ? U.GO : null],
            ['Fehler', ls.lastError || 'keiner', ls.lastError ? t.warn : null],
            ['Verbindung', ls.tls ? tls[ls.tls] : '--'],
            ['Gesendet', String(ls.sent) + (ls.queued ? '   (' + ls.queued + ' wartet)' : '')],
        ];
        rows.forEach((x, i) => U.row(cv, t, r.x + 24, r.w - 48, r.y + 92 + i * 46, x[0], x[1], x[2]));
        cv.text(v.open ? 'Lädt: alle ' + (settings.get('liveEvery') || 15) + ' s.' : 'Lädt nicht: alle 5 Minuten.', r.x + 24, r.y + 392, 20, t.dim);
        cv.text('Ende-zu-Ende verschlüsselt (AES-256): das Relay sieht keine Werte.', r.x + 24, r.y + 424, 20, t.dim);
        // the pairing code: the link holds the key; whoever scans it can follow the charge
        const url = L.pairUrl(), channel = L.ensurePairing().channel, size = 340;
        const w = U.qr(cv, q.x + (q.w - size) / 2, q.y + 60, size, url);
        cv.text('Mit der iPhone-Kamera scannen,', q.x + q.w / 2, q.y + 60 + w + 34, 20, t.text, { align: 'center' });
        cv.text('dann in "i4 Laden" öffnen.  Kanal ' + channel.slice(0, 8), q.x + q.w / 2, q.y + 60 + w + 60, 18, t.dim, { align: 'center' });
    }

    function render() {
        if (eng.drawn) eng.drawn();
        const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg), v = eng.view(), p = pg.page();
        if (rekeyArmed && Date.now() - rekeyArmed >= 8000) { rekeyArmed = 0; labels(); }
        if (p === 'live') drawLive(cv, t, v);
        else if (p === 'curve') drawCurve(cv, t, v);
        else if (p === 'log') drawLog(cv, t, v);
        else if (p === 'phone') drawPhone(cv, t, v);
        else U.diagPage(cv, t, eng.hv, eng.live, [['gelernte Felder', String(Object.keys(v.st.grid || {}).length)], ['Tempo', F(eng.live.speed, 1) + ' km/h'],
            ['Fahrzeugzustand', String(eng.live.cond) + (v.left ? '  (abgestellt: ohne Bildschirm nur 10 min gelesen)' : '')],
            ['Akku jetzt', U.flow(v.now && isNum(v.now.kwIn) ? v.now.kwIn : null) + (v.now && isNum(v.now.v) ? '   ' + F(v.now.v, 1) + ' V  ' + F(v.now.a, 2) + ' A' : '')],
            ['Zuletzt gelesen', U.fresh(v) ? U.fresh(v)[0] : '--']]);
        pg.header(cv, t, [U.demoBadge(v.demo), v.open && { text: 'LÄDT', color: U.GO }]);
        return ui.image('MAIN_GFX', cv);
    }
    labels();
    ctx.loop('MAIN', 2, render);
    settings.onChange(() => { labels(); });
    return render();
}

mgu.run({
    background(bg) { return engine(bg); },
    async start(ctx) {
        const eng = ctx.background && ctx.background.ok ? ctx.background : engine(ctx);
        startUi(ctx, eng).catch((e) => ctx.log.warn('first frame: ' + e));
    },
});
