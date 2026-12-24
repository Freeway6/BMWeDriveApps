'use strict';
/**
 * Recuperation - what slowing down gives back.
 *
 *   - per drive (lib/ev_trip.js: from moving off to 5 minutes standing): the energy the battery gave (driving,
 *     climate, everything) and took back while moving, the share that is, the range it added at this drive's
 *     consumption, the most it took at once.
 *   - per stop or slow-down (lib/ev_regen.js): how much of the energy the car had to lose came back, against how
 *     hard it braked: gentle braking lets the motors take it all, hard braking needs the friction brakes too.
 *   - totals and the last 100 drives.
 *
 * The battery's power is read over UDS (lib/ev_hv.js: pack voltage and current) about once a second while the car
 * moves (app.json autostart: also without its screens), the speed over SOME/IP. Nothing is read while the car
 * stands parked, or is locked and left.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { tr } = require('./ev_i18n');
const { Hv } = require('./ev_hv');
const { watchCar, MODE_LABEL } = require('./ev_signals');
const C = require('./ev_core');
const { TripClock } = require('./ev_trip');
const { Braking, byStrength } = require('./ev_regen');
const { CAR } = require('./ev_phys');
const { DemoDrive } = require('./ev_demo');
const U = require('./ev_ui');

const { isNum } = C;
const W = 1600, H = 520;
const MAX_EVENTS = 300;
const NAMES = { live: 'Now', events: 'Braking events', stops: 'Braking force', trips: 'Trips', diag: 'Diagnostics' };

/** What a drive's accumulators become in its summary (also for the drive going on). */
function tripSummary(o) {
    return { id: o.id, t0: o.t0, t1: o.t1, km: Math.round(o.km * 100) / 100, out: Math.round(o.out * 1000) / 1000, in: Math.round(o.in * 1000) / 1000,
        peak: Math.round(o.peak), stops: o.stops, eff: o.effAvail > 0 ? Math.round(o.effBack / o.effAvail * 1000) / 1000 : null,
        amb: isNum(o.amb) ? Math.round(o.amb) : null, mode: o.modes ? Object.keys(o.modes).sort((a, b) => o.modes[b] - o.modes[a])[0] || null : null, reason: o.reason };
}

/** One recorder: drives, their energy and the braking events; fed by readings (real or demo). */
function recorder(st, opts) {
    const car = () => Object.assign({}, CAR, { mass: opts.mass() });
    const trips = new TripClock(st, {
        make: () => ({ out: 0, in: 0, peak: 0, stops: 0, effBack: 0, effAvail: 0, amb: opts.ambient(), modes: {} }),
        summary: tripSummary,
        onClose: (s) => {
            if (!s) return;
            const d = C.dayKey(s.t0), day = st.days[d] || (st.days[d] = { km: 0, out: 0, in: 0 });
            day.km += s.km; day.out += s.out; day.in += s.in;
            const keys = Object.keys(st.days).sort();
            while (keys.length > 60) delete st.days[keys.shift()];
            st.total.km += s.km; st.total.out += s.out; st.total.in += s.in;
            if (opts.onClose) opts.onClose(s);
        },
    });
    const braking = new Braking({
        car: car(),
        onEvent: (e) => {
            st.events.push(e);
            if (st.events.length > MAX_EVENTS) st.events.splice(0, st.events.length - MAX_EVENTS);
            const o = trips.open;
            if (o) { o.stops++; if (isNum(e.eff)) { o.effBack += e.kwh; o.effAvail += e.avail; } }
        },
    });
    let prev = null, movedT = 0;
    return {
        trips, braking,
        speed(t, v) { trips.speed(t, v); if (isNum(v) && v > 1) movedT = t; },
        /** A battery reading: kw + gives power, - takes it. */
        power(t, kw, v, mode) {
            const o = trips.open;
            braking.car = car();
            if (o && prev && t - prev.t < 5000 && t > prev.t) {
                const h = (t - prev.t) / 3600000, avg = (kw + prev.kw) / 2;
                if (avg > 0) o.out += avg * h;
                else if (t - movedT < 5000) o.in += -avg * h;          // (standing: not recuperation)
                if (-kw > o.peak && t - movedT < 5000) o.peak = -kw;
                if (mode) o.modes[mode] = (o.modes[mode] || 0) + h;
            }
            if (isNum(v)) braking.sample(t, kw, v);
            prev = { t, kw };
        },
        check(t) { trips.check(t); },
    };
}

function engine(env) {
    const { log, settings, spec } = env;
    const fresh = () => ({ trips: [], open: null, events: [], days: {}, total: { km: 0, out: 0, in: 0 }, pick: {}, sign: null });
    const store = new C.Store(env.dataDir, 'regen.json', fresh(), log);
    const st = store.data;
    const hv = new Hv(env.signals, log, spec.config && spec.config.hv);
    hv.usePick(st.pick);
    hv.applySign(settings.get('signMode'), st.sign);
    settings.onChange((k) => { if (k === 'signMode') hv.applySign(settings.get('signMode'), st.sign); });
    const now = { kw: null, t: 0 };
    let rec = null;
    const live = watchCar(env.signals, log, ['speed', 'env', 'cond', 'fes'], { onSpeed: (v) => { if (rec && !demoOn()) rec.speed(Date.now(), v); } });
    rec = recorder(st, {
        mass: () => settings.get('mass') || CAR.mass, ambient: () => live.ambient,
        onClose: (s) => { log.info('drive ' + G.fmt(s.km, 1) + ' km: out ' + G.fmt(s.out, 2) + ' kWh, back ' + G.fmt(s.in, 2) + ' kWh'); st.pick = hv.pick; store.save(true); },
    });
    let visible = false, drawnT = 0, stopped = false, wake = null, soc = null, socT = 0;
    // the screen is up: the kit says so, or it was drawn just now (whoever looks at it is in the car: read, left or not)
    const shown = () => visible || Date.now() - drawnT < 5000;

    const sleep = (ms) => new Promise((res) => { const tm = setTimeout(() => { wake = null; res(); }, ms); wake = () => { clearTimeout(tm); wake = null; res(); }; });
    async function loop() {
        await hv.init();
        while (!stopped) {
            let wait = 2000;
            const t0 = Date.now();
            try {
                rec.check(t0);
                if (demoOn()) { demoTick(); wait = 250; }
                else if (hv.available && (shown() || (!live.left() && (rec.trips.open || live.driving())))) {
                    const p = await hv.power(true, 3000);
                    if (p) {
                        let s = hv.learnSign(p, live.speed);
                        // until the current's direction is known: the charge level every 20 s, to learn it from that
                        // in a few km (vote() needs half an hour of driving)
                        if (!s && !hv.signFixed) {
                            if (Date.now() - socT > 20000) { socT = Date.now(); const v = await hv.value('soc'); if (v !== null) soc = v; }
                            s = hv.learnTrend(p, soc, null);
                        }
                        if (s) { st.sign = s; store.save(true); }
                        now.kw = p.kw; now.t = Date.now();
                        rec.power(now.t, p.kw, live.speed, live.mode);
                        if (rec.trips.open) store.save(false, 60000);
                    }
                    wait = (settings.get('sample') || 1) * 1000 - (Date.now() - t0);
                } else wait = 5000;
            } catch (e) { log.warn('read: ' + (e && e.message || e)); }
            await sleep(Math.max(100, wait));
        }
    }

    /* ---------- demo: a drive going on, and drives before it ---------- */
    let demo = null;
    const demoOn = () => settings.get('demo') === 'on' || (settings.get('demo') === 'auto' && !hv.available && !now.t);
    function demoTick() {
        const t = Date.now();
        if (!demo) {
            const dst = fresh();
            const r = recorder(dst, { mass: () => settings.get('mass') || CAR.mass, ambient: () => 8 });
            // drives over the last days, then the one going on (15 minutes in)
            let tt = t - 9 * 86400000;
            for (let k = 0; k < 8; k++) {
                const d = new DemoDrive(11 + k, { ambient: 4 + k * 2 });
                const len = 900 + (k % 3) * 900;
                for (let i = 0; i < len; i++) { const s = d.step(1); r.speed(tt, s.speed); r.power(tt, s.kw, s.speed, s.mode); tt += 1000; }
                tt += 6 * 60000; r.check(tt); tt += 1.1 * 86400000;
            }
            const d = new DemoDrive(7);
            tt = t - 15 * 60000;
            for (let i = 0; i < 15 * 60 * 4; i++) { const s = d.step(0.25); r.speed(tt, s.speed); if (i % 4 === 0) r.power(tt, s.kw, s.speed, s.mode); tt += 250; }
            demo = { st: dst, r, d };
        }
        const s = demo.d.step(0.25);
        demo.r.speed(t, s.speed); demo.r.power(t, s.kw, s.speed, s.mode);
        demo.now = { kw: s.kw, speed: s.speed, mode: s.mode };
    }

    loop();
    return {
        ok: true, hv, live,
        setVisible(v) { visible = v; if (v && wake) wake(); },
        /** A frame was drawn: the screen is up (also when the kit has not said so); after a pause, read now. */
        drawn() { const was = shown(); drawnT = Date.now(); if (!was && wake) wake(); },
        view() {
            if (demoOn()) { if (!demo) demoTick(); return { demo: true, st: demo.st, kw: demo.now.kw, speed: demo.now.speed, mode: demo.now.mode, link: true }; }
            return { demo: false, st, kw: Date.now() - now.t < 5000 ? now.kw : null, speed: live.speed, mode: live.mode, link: hv.available, readT: hv.lastOk };
        },
        stop() { stopped = true; if (wake) wake(); },
    };
}

function startUi(ctx, eng) {
    const { ui, settings } = ctx;
    const F = C.fmt;
    const pages = () => ['live', 'events', 'stops', 'trips'].concat(settings.get('diagPage') ? ['diag'] : []);
    const pg = U.pager(ctx, pages, NAMES, () => render());
    const mi = () => settings.get('distUnit') === 'mi';
    const dU = () => mi() ? 'mi' : 'km';
    const speedUnit = () => mi() ? 'mph' : 'km/h';
    const D = (km) => C.dist(km, settings.get('distUnit'));
    const dist = (km, d) => U.num(D(km), d, dU());
    const pct = (x) => isNum(x) ? F(x * 100, 0) + ' %' : '--';
    const effColor = (t, e) => !isNum(e) ? t.dim : e >= 0.65 ? U.GO : e >= 0.45 ? t.text : t.warn;
    const gained = (s) => s && s.km > 0.5 && s.out > s.in ? s.in * s.km / (s.out - s.in) : null;
    const share = (s) => pct(s && s.out > 0 ? s.in / s.out : null);
    const speed = (e) => tr('{0} to {1}', F(D(e.v0), 0), F(D(e.v1), 0));
    const back = (e) => ({ text: U.num(e.kwh * 1000, 0, 'Wh'), color: U.GO, bold: true });
    const ratio = (t, e) => ({ text: pct(e.eff), color: effColor(t, e.eff) });
    const events = () => { pg.seek('events', 0); return pg.turn(1); };
    if (ui.onVisible) ui.onVisible((name, on) => { if (name === 'MAIN') eng.setVisible(on); });
    if (ui.isVisible && ui.isVisible('MAIN')) eng.setVisible(true);

    function drawLive(cv, t, v, regen) {
        const o = v.st.open, s = o ? tripSummary(o) : v.st.trips[v.st.trips.length - 1];
        const pc = U.cols(cv, [[770, 1], [758, 1]]);
        const r = U.panel(cv, t, pc[0], o ? tr('This trip') : s ? tr('Last trip') : tr('Energy balance'));
        if (s) U.heading(cv, t, r, (s.mode ? (MODE_LABEL[s.mode] ? tr(MODE_LABEL[s.mode]) : s.mode) + '  ·  ' : '') + tr('{0}', C.when(s.t0)));
        const kw = isNum(v.kw) && Math.abs(v.kw) < 0.05 ? 0 : v.kw;
        const label = regen ? tr('Energy recovery') : kw < 0 ? tr('Power in') : kw > 0 ? tr('Power out') : tr('Battery power');
        const side = U.dial(cv, t, r, { min: -200, max: 200, value: kw, text: F(kw, Math.abs(kw) < 10 ? 1 : 0), unit: 'kW',
            label, origin: 0, mark: 0, color: kw < 0 ? U.GO : t.link, detail: tr('Now  ·  {0}', U.num(D(v.speed), 0, speedUnit())) });
        const x = side.x, w = side.w, y = r.y;
        if (s) {
            const km = gained(s);
            U.text(cv, tr('Recovered'), x, y + 100, w, 26, t.dim);
            U.big(cv, t, x, y + 186, w, F(s.in, 2), 'kWh', 92, U.GO);
            U.text(cv, tr('Est. range gained'), x, y + 244, w, 26, t.dim);
            U.big(cv, t, x, y + 314, w, F(D(km), 1), dU(), 74);
            U.stats(cv, t, r, [[tr('Distance'), dist(s.km, 1)], [tr('Used'), U.num(s.out, 2, 'kWh')], [tr('Recovered share'), share(s), U.GO],
                [tr('Peak regen'), U.num(s.peak, 0, 'kW')]]);
        } else {
            U.text(cv, tr('No trips yet'), x, y + 164, w, 38, t.text, U.bold);
            U.text(cv, v.link ? tr('Starts when you drive') : tr('No battery data'), x, y + 219, w, 27, t.dim);
            U.stats(cv, t, r, [[tr('Distance'), '--'], [tr('Used'), '--'], [tr('Recovered share'), '--'], [tr('Peak regen'), '--']]);
        }
        const ev = v.st.events.slice(-5).reverse(), q = U.panel(cv, t, pc[1], tr('Recent braking events'), 234);
        if (ev.length) U.action(cv, t, q.x + q.w - 233, q.y + 9, 212, tr('Show all'), 'events', events, null, 'right');
        if (!ev.length) {
            U.note(cv, t, q.x, q.y + 50, q.w, q.h - 50, tr('No braking events yet\nEvents appear as you drive.'));
        } else {
            const cols = [[tr('Time'), 162], [speedUnit(), 154], ['m/s²', 90], [tr('Regen'), 125], [tr('Share'), 109]];
            U.table(cv, t, q.x + 18, q.y + 82, q.w - 36, cols,
                ev.map((e) => [C.when(e.t), speed(e), F(e.decel, 1), back(e), ratio(t, e)]), { rowH: 53, size: 26 });
            const msg = s && s.stops ? tr(s.stops === 1 ? '{0} braking event' : '{0} braking events', s.stops) + (isNum(s.eff) ? '  ·  ' + tr('{0} of braking energy recovered', pct(s.eff)) : '')
                : tr('Share of estimated braking energy');
            U.text(cv, msg, q.x + 26, q.y + q.h - 31, q.w - 52, 24, t.dim);
        }
        pg.command('BTN_ACT', tr('Braking events'), events);
    }

    function drawEvents(cv, t, v) {
        const ev = v.st.events.slice().reverse();
        const title = ev.length ? tr(ev.length === 1 ? '{0} braking event' : '{0} braking events', ev.length) + tr('  ·  Share of braking energy stored') : tr('Braking events');
        const cols = [[tr('Start'), 200], [tr('Speed ({0})', speedUnit()), 224], [tr('Duration'), 135], [tr('Deceleration'), 192], [tr('Peak'), 142],
            [tr('Est. braking energy'), 220], [tr('Regen'), 151], [tr('Share'), 139]];
        const win = U.history(cv, t, pg, title, cols, ev, (e) => [C.when(e.t), speed(e), U.num(e.s, 1, 's'), U.num(e.decel, 1, 'm/s²'),
            U.num(e.peak, 0, 'kW'), isNum(e.eff) ? U.num(e.avail * 1000, 0, 'Wh') : '--', back(e), ratio(t, e)],
        { empty: tr('No braking events yet\nReadings appear when energy flows back into the battery.') });
        pg.command('BTN_ACT', win.next ? tr('Older events') : tr('Back to top'), win.next || win.top);
    }

    function drawStops(cv, t, v) {
        const ev = v.st.events, bands = byStrength(ev);
        const pc = U.cols(cv, [[666, 2], [862, 3]]);
        const r = U.panel(cv, t, pc[0], tr('Recovery by braking force'));
        bands.forEach((b, i) => {
            const x = r.x + 30, w = r.w - 60, y = r.y + 113 + i * (r.h - 94) / bands.length;
            const name = tr(b.label), label = name[0].toUpperCase() + name.slice(1);
            const range = (b.hi < 99 ? b.lo + '–' + b.hi : tr('{0}+', b.lo)) + ' m/s²';
            const c = effColor(t, b.eff);
            U.text(cv, label, x, y, 122, 28, t.text, U.bold);
            U.text(cv, range + '  ·  ' + tr(b.n === 1 ? '{0} reading' : '{0} readings', b.n), x + 134, y, w - 252, 24, t.dim);
            U.text(cv, pct(b.eff), x + w, y, 112, 31, c, U.boldRight);
            cv.roundRect(x, y + 20, w, 14, 7, t.track);
            if (b.eff > 0) cv.roundRect(x, y + 20, Math.max(14, w * Math.min(1, b.eff)), 14, 7, c);
        });
        const q = U.panel(cv, t, pc[1], tr('Braking energy recovered (%)'));
        const pts = ev.filter((e) => isNum(e.eff) && isNum(e.decel) && e.decel >= 0);
        if (!pts.length) {
            U.note(cv, t, q.x, q.y + 50, q.w, q.h - 50, tr('No usable braking data yet\nCalculating the share requires speed and battery power.'));
        } else {
            U.heading(cv, t, q, tr('{0} of {1} usable', pts.length, ev.length));
            const max = Math.max.apply(null, [4].concat(pts.map((e) => e.decel)));
            const step = G.niceStep(max, 7);
            const ch = U.chart(cv, t, q.x + 18, q.y + 76, q.w - 36, q.h - 162, {
                xMin: 0, xMax: Math.ceil(max / step) * step, xStep: step, yMin: 0, yMax: pts.some((e) => e.eff > 1) ? 110 : 100, yStep: 25, series: [],
            });
            pts.forEach((e) => cv.circle(ch.X(e.decel), ch.Y(e.eff * 100), 5, U.withAlpha(effColor(t, e.eff), 0.8)));
            U.text(cv, tr('Deceleration (m/s²)  ·  One dot per braking event'), q.x + q.w / 2, q.y + q.h - 34, q.w - 56, 25, t.dim, U.center);
        }
        pg.command('BTN_ACT', tr('Braking events'), events);
    }

    function drawTrips(cv, t, v) {
        const list = v.st.trips.slice().reverse(), total = v.st.total;
        const km = gained(total);
        const title = list.length ? tr('Total  ·  {0}  ·  {1} recovered ({2})', dist(total.km, 0), U.num(total.in, 1, 'kWh'), share(total))
            + (isNum(km) ? tr('  ·  approx. {0} gained', dist(km, 0)) : '') : tr('Trips');
        const columns = [[tr('Start'), 198], [tr('Distance'), 155], [tr('Used'), 176], [tr('Regen'), 170], [tr('Share'), 128], [tr('Range gained'), 170],
            [tr('Peak'), 130], [tr('Braking events'), 170], [tr('Braking share'), 170]];
        const win = U.history(cv, t, pg, title, columns, list, (s) => [C.when(s.t0), dist(s.km, 1), U.num(s.out, 2, 'kWh'),
            { text: U.num(s.in, 2, 'kWh'), color: U.GO, bold: true }, share(s), dist(gained(s), 1), U.num(s.peak, 0, 'kW'), s.stops, ratio(t, s)],
        { empty: tr('No completed trips yet\nTrips are saved automatically.') });
        pg.command('BTN_ACT', win.next ? tr('Older trips') : tr('Back to top'), win.next || win.top);
    }

    function render() {
        if (eng.drawn) eng.drawn();
        const t = U.theme(ctx.theme()), cv = ctx.canvas(W, H).clear(t.bg), v = eng.view(), p = pg.page();
        const regen = isNum(v.kw) && v.kw <= -0.05 && isNum(v.speed) && v.speed > 1;
        if (p === 'live') drawLive(cv, t, v, regen);
        else if (p === 'events') drawEvents(cv, t, v);
        else if (p === 'stops') drawStops(cv, t, v);
        else if (p === 'trips') drawTrips(cv, t, v);
        else U.diagPage(cv, t, pg, eng.hv, eng.live, [[tr('Speed'), U.num(D(eng.live.speed), 1, speedUnit())],
            [tr('Drive mode'), String(eng.live.modeRaw)], [tr('Vehicle state'), String(eng.live.cond)], [tr('Last reading'), U.fresh(v) ? U.fresh(v)[0] : '--']]);
        pg.header(cv, t, U.badges(v, regen && { text: tr('Regenerating'), color: U.GO }, settings.get('sample')));
        return ui.image('MAIN_GFX', cv);
    }
    ctx.loop('MAIN', 4, render);
    return render();
}

mgu.run({
    background(bg) { return engine(bg); },
    async start(ctx) {
        const eng = ctx.background && ctx.background.ok ? ctx.background : engine(ctx);
        startUi(ctx, eng).catch((e) => ctx.log.warn('first frame: ' + e));
    },
});
