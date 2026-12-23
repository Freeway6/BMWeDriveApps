'use strict';
/**
 * Precondition - is the battery warm enough for fast charging, and what does it cost if not?
 *
 *   - the coldest cell's temperature decides how much power DC charging gets (lib/ev_model.js): the state
 *     (cold, cool, nearly, ready, warm, hot), how fast the cells warm (a line through the last 10 minutes of
 *     readings) and when they reach "warm enough" (setting) at that rate.
 *   - what to expect now and when warm: the DC power at the charge level now, the time to the charge level set,
 *     and what arriving in 10, 20 or 30 minutes would give at the present warming rate.
 *   - learned: the most each charge level x temperature band really took, from the Charge Curve app's charges
 *     (/tmp/i4ev-charge-grid.json) when it is installed; else a typical curve for the i4's battery.
 *   - history: the cells and the outside temperature over the last 6 hours. Read by itself every minute while
 *     the head unit is on and the car is not locked and left (app.json autostart); every 10 s while shown.
 *
 * Read only: the app does not switch preconditioning on. The car does that with route guidance to a DC charger
 * in BMW Maps (where its software has it).
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { tr } = require('./ev_i18n');
const { readChargeLevel } = require('./ev_charge');
const { Hv } = require('./ev_hv');
const { watchCar } = require('./ev_signals');
const C = require('./ev_core');
const M = require('./ev_model');
const U = require('./ev_ui');

const { isNum } = C;
const W = 1600, H = 520;
const GRID = '/tmp/i4ev-charge-grid.json';
const BG_MS = 60000, SHOWN_MS = 10000;
const SOC_MS = 30000, SOC_BG_MS = 300000;
const DRAWN_MS = 5000;           // the screen counts as up when it was drawn this recently (besides the kit's word)
const KEEP_H = 6;
const NAMES = { now: 'Now', plan: 'Plan', hist: 'History', diag: 'Diagnostics' };

/** °C per minute: the slope of a line through [t ms, T] points (null with too few, or under 3 minutes). */
function slope(pts) {
    if (pts.length < 3 || pts[pts.length - 1][0] - pts[0][0] < 180000) return null;
    const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
    let num = 0, den = 0;
    pts.forEach((p) => { num += (p[0] - mx) * (p[1] - my); den += (p[0] - mx) * (p[0] - mx); });
    return den > 0 ? num / den * 60000 : null;
}

/** The state of the coldest cell for fast charging: [label, theme colour key, advice]. */
function stateOf(T, warmAt) {
    if (!isNum(T)) return [tr('No data'), 'dim', tr('Waiting for temperature')];
    if (T < 10) return [tr('Cold'), 'link', tr('Slower DC charging')];
    if (T < warmAt - 5) return [tr('Cool'), 'warn', tr('Reduced DC power')];
    if (T < warmAt) return [tr('Almost warm'), 'link', tr('Close to target temperature')];
    if (T <= 38) return [tr('Ready'), 'go', tr('Warm enough for fast charging')];
    if (T <= 45) return [tr('Very warm'), 'warn', tr('Power may drop')];
    return [tr('Hot'), 'crit', tr('Reduced DC power')];
}

function engine(env) {
    const { log, settings, spec } = env;
    const store = new C.Store(env.dataDir, 'precond.json', { hist: [], pick: {}, sign: null }, log);
    const st = store.data;
    const hv = new Hv(env.signals, log, spec.config && spec.config.hv);
    hv.usePick(st.pick);
    hv.applySign('auto', st.sign);
    const live = watchCar(env.signals, log, ['speed', 'env', 'cond', 'eff'], { battOffset: () => settings.get('battOffset') });
    const now = { temp: null, tempT: 0, soc: null, socT: 0, socSource: null, energy: null, kw: null, kwT: 0 };
    let refreshLevel = false;
    const recent = [];            // [t, coldest cell] of the last 10 minutes
    let visible = false, drawnT = 0, stopped = false, wake = null, grid = null, gridT = 0;
    // the screen is up: the kit says so, or it was drawn just now (whoever looks at it is in the car: read, left or not)
    const shown = () => visible || Date.now() - drawnT < DRAWN_MS;

    /** The cells: the battery unit's (lowest, highest, average), else the car's own battery temperature signal. */
    const cells = () => {
        if (now.temp && Date.now() - now.tempT < 5 * 60000) return now.temp;
        if (live.batt && Date.now() - live.battT < 5 * 60000) return { min: isNum(live.batt.min) ? live.batt.min : live.batt.avg, max: live.batt.max, avg: live.batt.avg, car: true };
        return null;
    };
    function keep(t) {
        const c = cells();
        if (!c) return;
        recent.push([t, c.min]);
        while (recent.length && t - recent[0][0] > 10 * 60000) recent.shift();
        const last = st.hist[st.hist.length - 1];
        if (!last || t - last[0] >= 55000) {
            st.hist.push([t, round(c.min), round(c.max), round(live.ambient), round(now.soc)]);
            while (st.hist.length && t - st.hist[0][0] > KEEP_H * 3600000) st.hist.shift();
            st.pick = hv.pick;
            store.save(false, 300000);
        }
    }
    const round = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);

    async function read() {
        const t = Date.now();
        const g = await hv.group('temp');
        if (g && (isNum(g.min) || isNum(g.avg))) { now.temp = { min: isNum(g.min) ? g.min : g.avg, max: g.max, avg: isNum(g.avg) ? g.avg : (isNum(g.min) && isNum(g.max) ? (g.min + g.max) / 2 : null) }; now.tempT = t; }
        if (refreshLevel || !isNum(now.soc) || t < now.socT || t - now.socT >= (shown() ? SOC_MS : SOC_BG_MS)) {
            refreshLevel = false;
            await readChargeLevel(hv, now);
        }
        if (shown()) {
            const p = await hv.power(true, 10000);
            if (p) {
                // the current's direction from the charge level going up or down ("Lädt gerade" needs it)
                const s = hv.learnSign(p, live.speed) || hv.learnTrend(p, now.soc, now.energy && now.energy.cap, t);
                if (s) { st.sign = s; store.save(true); }
                now.kw = p.kw; now.kwT = t;
            }
        }
        keep(t);
    }
    const sleep = (ms) => new Promise((res) => { const tm = setTimeout(() => { wake = null; res(); }, ms); wake = () => { clearTimeout(tm); wake = null; res(); }; });
    async function loop() {
        await hv.init();
        while (!stopped) {
            try {
                if (Date.now() - gridT > 60000) { const j = C.readJson(GRID, null); grid = j && j.grid ? j.grid : null; gridT = Date.now(); }
                if (demoOn()) demoTick();
                // the screen up: whatever the car's state says (it may count as left with someone in it)
                else if (hv.available && (shown() || !live.left())) await read();
                else if (live.batt) keep(Date.now());           // the car's own signal costs nothing
            } catch (e) { log.warn('read: ' + (e && e.message || e)); }
            await sleep(shown() || demoOn() ? SHOWN_MS : BG_MS);
        }
    }

    /* ---------- demo: on the way to a charger, the cells warming from 9 °C ---------- */
    let demo = null;
    const demoOn = () => settings.get('demo') === 'on' || (settings.get('demo') === 'auto' && !hv.available && !now.tempT && !live.batt);
    function demoTick() {
        const t = Date.now();
        if (!demo) {
            demo = { t0: t - 25 * 60000, hist: [], recent: [] };
            for (let m = -150; m <= 0; m++) {
                const tt = t + m * 60000, warm = Math.max(0, m + 25);
                const T = m < -25 ? 7 + Math.sin(m / 40) * 0.6 : 7 + warm * 0.42;
                demo.hist.push([tt, round(T), round(T + 2.4), round(3 + Math.sin(m / 70)), round(m < -60 ? 41 : 41 - (m + 60) * 0.3)]);
                if (m > -10) demo.recent.push([tt, T]);
            }
        }
        const m = (t - demo.t0) / 60000, T = 7 + m * 0.42;
        demo.now = { temp: { min: T, max: T + 2.4, avg: T + 1.2 }, soc: Math.max(5, 23.5 - m * 0.05), kw: 24, ambient: 3, speed: 112 };
        demo.recent.push([t, T]);
        while (demo.recent.length && t - demo.recent[0][0] > 10 * 60000) demo.recent.shift();
        if (t - demo.hist[demo.hist.length - 1][0] >= 55000) demo.hist.push([t, round(T), round(T + 2.4), 3, round(demo.now.soc)]);
    }

    loop();
    return {
        ok: true, hv, live,
        setVisible(v) { visible = v; if (v && wake) wake(); },
        /** A frame was drawn: the screen is up (also when the kit has not said so); after a pause, read now. */
        drawn() { const was = shown(); drawnT = Date.now(); if (!was && wake) wake(); },
        readNow() { refreshLevel = true; if (wake) wake(); },
        view() {
            if (demoOn()) {
                if (!demo) demoTick();
                return { demo: true, cells: demo.now.temp, soc: demo.now.soc, kw: demo.now.kw, ambient: demo.now.ambient, speed: demo.now.speed,
                    rate: slope(demo.recent), hist: demo.hist, grid: null, link: true };
            }
            const c = cells(), age = Date.now() - now.socT;
            const fresh = hv.available && age >= 0 && age <= SOC_MS * 1.5;
            return { demo: false, cells: c, soc: fresh ? now.soc : null, socSource: fresh ? now.socSource : null,
                kw: Date.now() - now.kwT < 30000 ? now.kw : null, ambient: live.ambient, speed: live.speed,
                rate: slope(recent), hist: st.hist, grid, link: hv.available, left: live.left(), readT: hv.lastOk };
        },
        stop() { stopped = true; if (wake) wake(); },
    };
}

function startUi(ctx, eng) {
    const { ui, settings } = ctx;
    const F = C.fmt;
    const pages = () => ['now', 'plan', 'hist'].concat(settings.get('diagPage') ? ['diag'] : []);
    const pg = U.pager(ctx, pages, NAMES, () => render());
    const tU = () => settings.get('tempUnit') === 'f' ? '°F' : '°C';
    const T = (c) => C.temp(c, settings.get('tempUnit'));
    const fmtT = (c, d) => U.num(T(c), d || 0, tU());
    const rateT = (r) => U.signed(isNum(r) ? r * (tU() === '°F' ? 1.8 : 1) : null, 2, tU() + '/min');
    const opts = (v) => ({ battery: settings.get('battery'), grid: v.grid, charger: Number(settings.get('charger')) });
    const minutes = U.minutes;
    let readUntil = 0;
    const refresh = () => {
        if (Date.now() >= readUntil) { eng.readNow(); readUntil = Date.now() + 2000; }
        return render();
    };
    if (ui.onVisible) ui.onVisible((name, on) => { if (name === 'MAIN') eng.setVisible(on); });
    if (ui.isVisible && ui.isVisible('MAIN')) eng.setVisible(true);

    function drawNow(cv, t, v, temp, state, color) {
        const warm = settings.get('warmAt'), target = Number(settings.get('target'));
        const pc = U.cols(cv, [[740, 2], [788, 3]]);
        const r = U.panel(cv, t, pc[0], tr('Battery temperature'), 238);
        if (v.demo || !v.link || !cv.own) {
            const fresh = U.fresh(v);
            if (fresh) U.heading(cv, t, r, fresh[0], fresh[1] ? t.warn : null);
            else if (v.cells && v.cells.car) U.heading(cv, t, r, tr('Vehicle reading'));
        } else {
            const pending = Date.now() < readUntil;
            U.action(cv, t, r.x + r.w - 230, r.y + 9, 210, pending ? tr('Requested') : tr('Refresh'), 'read', pending ? null : refresh);
        }
        const side = U.dial(cv, t, r, {
            min: -10, max: 50, value: temp, text: F(T(temp), 1), unit: tU(), label: v.cells && v.cells.car ? tr('Vehicle reading') : tr('Coldest cell'),
            detail: tr('Ready at {0}', fmtT(warm)), mark: warm, color,
            zones: [[-10, 10, t.cold], [10, warm - 5, t.warn], [warm - 5, warm, t.link], [warm, 38, U.GO], [38, 45, t.warn], [45, 50, t.crit]],
        });
        const x = side.x, w = side.w, y = r.y;
        const toWarm = isNum(temp) && temp < warm && v.rate > 0.05 ? (warm - temp) / v.rate : null;
        U.text(cv, state[0], x, y + 154, w, 67, color, U.bold);
        U.text(cv, state[2], x, y + 198, w, 27, t.text);
        const trend = !isNum(temp) ? tr('No reading yet') : !isNum(v.rate) ? tr('Trend after about 3 min')
            : v.rate < -0.05 ? tr('Cooling') : v.rate > 0.05 ? tr('Warming') : tr('Temperature steady');
        if (isNum(toWarm)) {
            U.text(cv, tr('Ready in about'), x, y + 255, w, 26, t.dim);
            U.text(cv, minutes(toWarm), x, y + 316, w, 58, t.text, U.bold);
        } else U.text(cv, trend, x, y + 284, w, 34, t.dim, U.bold);
        U.stats(cv, t, r, [[tr('Warmest cell'), fmtT(v.cells && v.cells.max, 1)], [tr('Change'), rateT(v.rate)], [tr('Outside'), fmtT(v.ambient)]]);

        const o = opts(v), refT = 30, reached = isNum(v.soc) && v.soc >= target;
        const q = U.panel(cv, t, pc[1], tr('DC estimate'), 280);
        U.heading(cv, t, q, tr('{0} kW charger', o.charger));
        if (!isNum(v.soc)) {
            U.note(cv, t, q.x, q.y + 50, q.w, q.h - 50, tr('Charge level unavailable\nEstimates need a charge level reading.'));
            return;
        }
        const midpoint = q.x + q.w / 2, width = q.w / 2 - 60;
        cv.fillRect(midpoint - 1, y + 88, 2, 184, U.withAlpha(t.tick, 0.45));
        const times = [temp, refT].map((cell, i) => {
            const left = q.x + i * q.w / 2 + 34;
            const kw = isNum(cell) ? M.expectKw(v.soc, cell, o) : null;
            const m = isNum(cell) ? M.chargeMinutes(v.soc, target, cell, o) : null;
            U.text(cv, (i ? tr('At {0}', fmtT(cell)) : tr('Now')) + '  ·  ' + F(v.soc, 0) + ' %', left, y + 111, width, 27, t.dim);
            U.big(cv, t, left, y + 199, width, F(kw, 0), 'kW', 94, i ? U.GO : color);
            U.text(cv, reached ? tr('Target reached') : tr('To {0} %', target) + '  ·  ' + minutes(m && m.min), left, y + 256, width, 32, t.text, U.bold);
            return m && m.min;
        });
        const diff = isNum(times[0]) && isNum(times[1]) ? times[0] - times[1] : null;
        const info = reached ? tr('Target of {0} % already reached', target) : !isNum(diff) ? tr('Waiting for battery temperature')
            : Math.abs(diff) < 1 ? tr('Similar charging times') : tr(diff > 0 ? 'About {0} longer now' : 'About {0} faster now', minutes(Math.abs(diff)));
        cv.roundRect(q.x + 26, y + 295, q.w - 52, 62, 10, U.withAlpha(t.link, 0.1));
        U.text(cv, info, midpoint, y + 336, q.w - 80, 31, diff >= 5 ? t.warn : t.text, U.boldCenter);
        const charging = isNum(v.kw) && v.kw < -1.2 && isNum(v.speed) && v.speed < 1;
        const tip = charging ? tr('Battery taking in {0} kW', F(-v.kw, 1)) : isNum(temp) && temp < warm && !reached
            ? tr('Select a DC charger in BMW Maps to preheat.') : tr('This app only monitors battery temperature.');
        const learned = Object.keys(v.grid || {}).length > 0;
        U.text(cv, tip, midpoint, y + q.h - 62, q.w - 56, 25, charging ? U.GO : t.text, U.center);
        U.text(cv, learned ? tr('Based on the i4 curve and your sessions') : tr('Based on a typical i4 charging curve'), midpoint, y + q.h - 24, q.w - 56, 22, t.dim, U.center);
    }

    function drawPlan(cv, t, v, temp) {
        const o = opts(v), target = Number(settings.get('target'));
        const pc = U.cols(cv, [[820, 3], [708, 2]]);
        const r = U.panel(cv, t, pc[0], tr('DC estimate (kW)'));
        U.heading(cv, t, r, tr('{0} kW charger', o.charger));
        const curve = (cell) => {
            const pts = [];
            for (let q = 0; q <= 100; q += 2) pts.push([q, M.expectKw(q, cell, o)]);
            return pts;
        };
        const now = isNum(temp) ? curve(temp) : [], warm = curve(30);
        const point = now.length && isNum(v.soc) ? [v.soc, M.expectKw(v.soc, temp, o), t.link] : null;
        const peak = Math.max.apply(null, now.concat(warm, point ? [point] : []).map((p) => p[1]));
        const step = G.niceStep(peak, 5);
        U.legend(cv, t, r.x + 24, r.y + 92, r.w - 52, [now.length && [tr('Now at {0}', fmtT(temp, 1)), t.link], [tr('At {0}', fmtT(30)), U.GO, true]]);
        U.chart(cv, t, r.x + 16, r.y + 105, r.w - 32, r.h - 125, {
            xMin: 0, xMax: 100, xStep: 10, xFmt: (v) => v + ' %', yMin: 0, yMax: Math.ceil(peak / step) * step, yStep: step,
            series: [{ pts: warm, color: U.GO, width: 3, dash: true }, { pts: now, color: t.link, width: 4, fill: 0.14 }], cursor: point,
        });

        const q = U.panel(cv, t, pc[1], tr('Arrival at fast charger'));
        const driving = isNum(v.speed) && v.speed > 5;
        const rows = [0, 10, 20, 30].map((m) => {
            const cell = !m ? temp : isNum(temp) && isNum(v.rate) ? Math.min(Math.max(temp, 35), temp + v.rate * m) : null;
            const soc = isNum(v.soc) ? Math.max(0, v.soc - (driving ? 0.4 * m : 0)) : null;
            const possible = isNum(cell) && isNum(soc) && (!m || soc > 0);
            const kw = possible ? M.expectKw(soc, cell, o) : null;
            const mm = possible ? M.chargeMinutes(soc, target, cell, o) : null;
            return [m ? tr('In {0} min', m) : tr('Now'), fmtT(cell), U.num(soc, 0, '%'), { text: U.num(kw, 0, 'kW'), color: isNum(kw) && t.link, bold: true },
                isNum(soc) && soc >= target ? tr('Reached') : minutes(mm && mm.min)];
        });
        U.table(cv, t, q.x + 20, q.y + 80, q.w - 40,
            [[tr('Arrival'), 127], [tr('Cells'), 118], [tr('Battery'), 91], [tr('Power'), 138], [tr('To {0} %', target), 132]], rows, { rowH: 58, size: 27 });
        const trend = isNum(v.rate) ? tr('At the current rate of {0}', rateT(v.rate)) : tr('Estimate after about 3 min of temperature readings');
        U.text(cv, trend, q.x + 28, q.y + q.h - 66, q.w - 56, 25, t.text);
        U.text(cv, driving ? tr('Assumes driving  ·  -0.4 % per minute') : tr('Assumes parked  ·  constant charge level'),
            q.x + 28, q.y + q.h - 26, q.w - 56, 23, t.dim);
    }

    function drawHist(cv, t, v) {
        const r = U.panel(cv, t, null, tr('Temperature ({0})  ·  Last {1} hours', tU(), KEEP_H));
        const end = Date.now(), start = end - KEEP_H * 3600000;
        const samples = (v.hist || []).filter((p) => p[0] >= start && p[0] <= end);
        const mark = T(settings.get('warmAt')), all = [mark], series = [], labels = [];
        // Never join the last sample before parking to the first one hours later.
        [[3, tr('Outside'), t.dim], [2, tr('Warmest cell'), t.warn], [1, tr('Coldest cell'), t.link]].forEach((spec) => {
            const i = spec[0], color = spec[2];
            let line, last = null, present = false;
            samples.forEach((p) => {
                if (!isNum(p[i])) return;
                if (!line || p[0] - last > 3 * BG_MS) {
                    line = [];
                    series.push({ pts: line, color, width: i === 1 ? 4 : 3, dash: i === 3 });
                }
                line.push([(p[0] - end) / 3600000, T(p[i])]);
                all.push(T(p[i]));
                last = p[0];
                present = true;
            });
            if (present) labels.push([spec[1], color, i === 3]);
        });
        if (!series.length) {
            U.note(cv, t, r.x, r.y + 50, r.w, r.h - 50, tr('No temperature readings yet\nOne reading per minute when a signal is available.'));
            return;
        }
        labels.push([tr('Ready at {0}', fmtT(settings.get('warmAt'))), U.GO]);
        U.legend(cv, t, r.x + 540, r.y + 46, r.w - 570, labels);
        const lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
        const step = G.niceStep(Math.max(10, hi - lo), 6);
        U.chart(cv, t, r.x + 18, r.y + 74, r.w - 36, r.h - 94, {
            xMin: -KEEP_H, xMax: 0, xStep: 1, xFmt: (x) => x === 0 ? tr('Now') : C.when(end + x * 3600000).slice(-5),
            yMin: Math.floor((lo - 1) / step) * step, yMax: Math.ceil((hi + 1) / step) * step, yStep: step,
            series, marks: [{ y: mark, color: U.GO }],
        });
    }

    function render() {
        if (eng.drawn) eng.drawn();
        const t = U.theme(ctx.theme()), cv = ctx.canvas(W, H).clear(t.bg), v = eng.view(), p = pg.page();
        const temp = v.cells && v.cells.min, state = stateOf(temp, settings.get('warmAt'));
        const color = state[1] === 'go' ? U.GO : t[state[1]];
        if (p !== 'diag') pg.command('BTN_ACT', tr('Refresh'), refresh);
        if (p === 'now') drawNow(cv, t, v, temp, state, color);
        else if (p === 'plan') drawPlan(cv, t, v, temp);
        else if (p === 'hist') drawHist(cv, t, v);
        else U.diagPage(cv, t, pg, eng.hv, eng.live, [[tr('Learned bins'), String(Object.keys(v.grid || {}).length)],
            [tr('Vehicle battery temp.'), JSON.stringify(eng.live.batt)], [tr('Vehicle state'), String(eng.live.cond)], [tr('Last reading'), U.fresh(v) ? U.fresh(v)[0] : '--']]);
        const status = v.socSource === 'bms' ? { text: tr('BMS charge level'), color: 'warn' } : isNum(temp) && { text: state[0], color };
        pg.header(cv, t, U.badges(v, status, SHOWN_MS / 1000));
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
