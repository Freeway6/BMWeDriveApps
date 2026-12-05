'use strict';
/**
 * ev_ui.js - what the four apps' screens share: page tabs and buttons, label/value rows, the Diagnostics page, and
 * the page's room across (iDrive 8's screen is wider: span, cols, wide, fit).
 *
 *   const pg = pager(ctx, () => ['live', 'curve', 'log'], NAMES, render);
 *   pg.page() -> 'live'      pg.header(cv, t, [badge])      pg.turn(2)
 */
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const { isNum, when, fmt, dur } = require('./ev_core');
const QR = require('./kit/qr');

const GO = '#2fd27a';

/**
 * The page's room across, in the page's px. iDrive 7 (and the HMI's own picture): the page's 0..1600. iDrive 8,
 * whose screen is wider than the page scaled to its height: also the room the kit leaves beside it (cv.wide,
 * kit/runtime/display.js), so x0 < 0 and x1 > 1600. Content goes from x0 + 24 to x1 - 24 (24..1576 on the page).
 */
function span(cv) {
    const w = cv.wide;
    return w ? { x0: -w.l, x1: cv.w + w.r, w: cv.w + w.l + w.r, more: w.l + w.r } : { x0: 0, x1: cv.w, w: cv.w, more: 0 };
}

/**
 * Panels side by side across the page's room: list [[width, share], ...] with their widths on iDrive 7's page
 * (with 24 px between them they fill 24..1576), each widened by its share of the room a wider screen has more
 * (iDrive 8). Returns [{ x, w }, ...]; the last one ends at x1 - 24.
 */
function cols(cv, list) {
    const sp = span(cv), share = (c) => (c[1] == null ? 1 : c[1]);
    const shares = list.reduce((a, c) => a + share(c), 0) || 1;
    const more = Math.max(0, sp.w - 48 - list.reduce((a, c) => a + c[0], 0) - 24 * (list.length - 1));
    let x = sp.x0 + 24;
    return list.map((c, i) => {
        const w = i === list.length - 1 ? sp.x1 - 24 - x : Math.round(c[0] + more * share(c) / shares);
        const r = { x, w };
        x += w + 24;
        return r;
    });
}

/** One panel over the page's whole room (G.panel's rect: x, y, w, h). */
function wide(cv, t, y, h, title) {
    const sp = span(cv);
    return G.panel(cv, t, sp.x0 + 24, y, sp.w - 48, h, title);
}

/** Table columns (G.table) made for a table base px wide, widened in step to one w px wide. */
function fit(columns, base, w) {
    const k = w > base ? w / base : 1;
    return columns.map((c) => Object.assign({}, c, { w: Math.round(c.w * k) }));
}

/**
 * Pages turned with the bar buttons BTN_PAGE / BTN_PREV, or a tap on their tab. list() can change (a
 * Diagnostics page that is switched on); NAMES: id -> tab label.
 */
function pager(ctx, list, names, render) {
    let i = 0;
    const pages = () => list();
    const fix = () => { const n = pages().length; if (i >= n) i = 0; return n; };
    const turn = (n) => { const len = pages().length; i = ((n % len) + len) % len; return render(); };
    ctx.ui.onClick('BTN_PAGE', () => { fix(); return turn(i + 1); });
    ctx.ui.onClick('BTN_PREV', () => { fix(); return turn(i - 1); });
    ctx.onTab((k) => turn(k));
    return {
        page: () => { fix(); return pages()[i]; },
        index: () => { fix(); return i; },
        turn,
        header: (cv, t, badges) => { fix(); G.frame(cv, t, pages().map((p) => names[p] || p), i, badges || []); },
    };
}

/** Label left, value right, on one line. */
function row(cv, t, x, w, y, label, value, color) {
    cv.text(String(label).toUpperCase(), x, y, 20, t.dim, { font: 'bold', spacing: 1.2 });
    cv.text(value, x + w, y, 26, color || (value === '--' ? t.dim : t.text), { font: 'bold', align: 'right' });
}

/** A big number with its unit after it; returns the width drawn. */
function big(cv, t, x, y, text, unit, size, color, align) {
    const has = text !== '--' && text != null;
    const s = has ? String(text) : '--';
    const w = cv.textWidth(s, size, { font: 'num' }), uw = unit ? cv.textWidth(' ' + unit, Math.round(size * 0.32), { font: 'bold' }) : 0;
    const x0 = align === 'right' ? x - w - uw : align === 'center' ? x - (w + uw) / 2 : x;
    cv.text(s, x0, y, size, has ? color || t.text : t.dim, { font: 'num' });
    if (unit) cv.text(' ' + unit, x0 + w, y, Math.round(size * 0.32), t.dim, { font: 'bold' });
    return w + uw;
}

const num = (v, d, unit) => (isNum(v) ? fmt(v, d) + (unit ? ' ' + unit : '') : '--');

/** What the battery does, from kW into it: 'nimmt 11,2 kW auf', 'gibt 0,6 kW ab', '0 kW', or '--'. */
function flow(kwIn) {
    if (!isNum(kwIn)) return '--';
    if (Math.abs(kwIn) < 0.05) return '0 kW';
    return kwIn > 0 ? 'nimmt ' + fmt(kwIn, 1) + ' kW auf' : 'gibt ' + fmt(-kwIn, 1) + ' kW ab';
}

/**
 * How fresh a view's values are (v.readT: when the battery unit last answered), for a screen that reads every few
 * seconds while it shows: ['gelesen vor 3 s', false], older than STALE_MS ['seit 2 min keine Werte', true] (true:
 * warn). null for the demo and without a diagnostic link (the screen says that itself).
 */
const STALE_MS = 15000;
function fresh(v, now) {
    if (!v || v.demo || !v.link) return null;
    if (!v.readT) return ['noch keine Werte', true];
    const ms = Math.max(0, (now || Date.now()) - v.readT), age = ms < 60000 ? Math.round(ms / 1000) + ' s' : dur(ms);
    return ms <= STALE_MS ? ['gelesen vor ' + age, false] : ['seit ' + age + ' keine Werte', true];
}
const signed = (v, d, unit) => (isNum(v) ? (v > 0 ? '+' : '') + fmt(v, d) + (unit ? ' ' + unit : '') : '--');

/** A text in the middle of a rect, dim (no data yet, explanations). Several lines: \n. */
function note(cv, t, x, y, w, h, text, color) {
    const lines = String(text).split('\n');
    lines.forEach((l, k) => cv.text(l, x + w / 2, y + h / 2 + (k - (lines.length - 1) / 2) * 32 + 8, 22, color || t.dim, { align: 'center' }));
}

/** Tag with a coloured dot, e.g. state: READY. */
function tag(cv, t, x, y, text, color, size) {
    const s = size || 24;
    cv.circle(x + s * 0.35, y - s * 0.34, s * 0.28, color);
    return cv.text(text, x + s * 0.9, y, s, color, { font: 'bold', spacing: 1.2 }) + s * 0.9;
}

/**
 * Diagnostics page: every UDS reply the app got (unit, identifier, bytes, value or why not) and the SOME/IP
 * values it saw, to check and adjust the identifiers on this car (app.json config.hv).
 */
function diagPage(cv, t, hv, live, extra, scrollY) {
    const r = wide(cv, t, 44, 468, 'Diagnose: Batteriesteuergerät und Signale');
    const y0 = r.y + 70 - (scrollY || 0);
    cv.clip(r.x, r.y + 48, r.w, r.h - 52);
    // a wider screen shows more of each reply (its bytes as hex: 3 characters each)
    const bytes = Math.round(64 * (r.w - 48) / 1504 / 3) * 3 + 1;
    const rows = (hv ? hv.raws() : []).map((x) => [x.label, x.ok ? fmt(x.value, 3) : '--', x.ok ? '' : x.why || '', (x.bytes || '').slice(0, bytes), when(x.t)]);
    G.table(cv, t, r.x + 24, y0, r.w - 48, fit([
        { label: 'Gerät DID', w: 190 }, { label: 'Wert', w: 170, align: 'right' }, { label: '', w: 260 },
        { label: 'Antwort', w: 760, size: 18 }, { label: 'Um', w: 120, align: 'right' }], 1504, r.w - 48),
    rows, { rowH: 34, size: 20, empty: hv && hv.available ? 'Noch keine Antworten' : 'Keine Diagnoseverbindung (Vorschau, oder die Headunit startet noch)' });
    let y = y0 + 40 + Math.max(1, rows.length) * 34 + 30;
    const lines = [];
    if (hv) lines.push(['Stromrichtung', (hv.powerSign() > 0 ? '+1' : '-1') + (hv.sign ? ' (gelernt / eingestellt)' : ' (app.json)')], ['Abfragen', String(hv.reads)]);
    Object.keys((live && live.raw) || {}).forEach((k) => lines.push([k, live.raw[k]]));
    (extra || []).forEach((e) => lines.push(e));
    const chars = Math.round(110 * (r.w - 324) / 1228);
    lines.forEach((l) => { cv.text(String(l[0]).toUpperCase(), r.x + 24, y, 18, t.dim, { font: 'bold' }); cv.text(String(l[1]).slice(0, chars), r.x + 300, y, 18, t.text); y += 30; });
    cv.noclip();
    return y + (scrollY || 0) - y0;
}

/**
 * G.chart with its y unit above the axis labels (G.chart puts it where the top label is) and room for it:
 * the same arguments; returns what G.chart returns ({ X, Y, px, py, pw, ph }).
 */
function chart(cv, t, x, y, w, h, g) {
    const unit = g.yUnit, padTop = g.padTop == null ? 30 : g.padTop;
    // the axes' numbers with a decimal comma
    const dec = (v) => fmt(v, Math.abs(v % 1) > 1e-9 ? 1 : 0);
    const r = G.chart(cv, t, x, y, w, h, Object.assign({ xFmt: dec, yFmt: dec }, g, { yUnit: null, padTop }));
    if (unit) cv.text(unit, x + 4, y + 12, 15, t.dim, { font: 'bold' });
    return r;
}

/**
 * Vertical bars, one per item, in x, y, w, h: items [{ label, value, text, sub, color }] (value null: an empty
 * slot), the value's text over each bar, label and sub under it. o.max: the scale's top (else the largest), o.mark:
 * a value drawn as a line across (e.g. the average) with o.markLabel.
 */
function bars(cv, t, x, y, w, h, items, o) {
    o = o || {};
    const vals = items.map((i) => i.value).filter(isNum), max = o.max || (vals.length ? Math.max.apply(null, vals.concat(isNum(o.mark) ? [o.mark] : [])) * 1.15 : 1);
    const n = items.length, slot = w / n, bw = Math.min(110, slot * 0.62), base = y + h - 56, top = y + 34;
    const Y = (v) => base - (base - top) * Math.max(0, Math.min(1, v / max));
    cv.fillRect(x, base, w, 1.5, U_tick(t));
    items.forEach((it, i) => {
        const cx = x + slot * (i + 0.5);
        if (isNum(it.value)) {
            const c = it.color ? t[it.color] || it.color : t.accent;
            cv.roundRect(cx - bw / 2, Y(it.value), bw, base - Y(it.value), 4, withAlpha(c, 0.85));
            cv.text(it.text != null ? it.text : fmt(it.value, 1), cx, Y(it.value) - 10, 24, t.text, { align: 'center', font: 'bold' });
        } else cv.text('--', cx, base - 10, 22, t.dim, { align: 'center' });
        cv.text(it.label, cx, base + 28, 19, t.text, { align: 'center' });
        if (it.sub) cv.text(it.sub, cx, base + 50, 16, t.dim, { align: 'center' });
    });
    if (isNum(o.mark)) {
        cv.fillRect(x, Math.round(Y(o.mark)), w, 2, withAlpha('#ffffff', 0.55));
        if (o.markLabel) cv.text(o.markLabel + ' ' + fmt(o.mark, 1), x + w + 10, Y(o.mark) + 6, 18, t.dim);
    }
}
const U_tick = (t) => withAlpha(t.tick || '#ffffff', 0.6);

/** Badges in the header: DEMO, and the app's own (e.g. CHARGING). */
const demoBadge = (on) => on && { text: 'DEMO', color: 'warn' };

/**
 * A QR code of text at x, y, at most size wide (dark on white, with its 4-module quiet zone; error correction M, the
 * smallest version it fits in), each module whole pixels. Returns the width drawn. Rows of dark modules are drawn as
 * one rectangle each run (a few hundred calls rather than thousands).
 */
function qr(cv, x, y, size, text) {
    const code = QR.encode(Buffer.from(String(text), 'utf8'), { ecl: 'M' });
    const n = code.size, quiet = 4, mod = Math.max(1, Math.floor(size / (n + 2 * quiet))), w = mod * (n + 2 * quiet);
    cv.fillRect(x, y, w, w, '#ffffff');
    for (let r = 0; r < n; r++) {
        let run = -1;
        for (let c = 0; c <= n; c++) {
            const dark = c < n && code.get(c, r);
            if (dark && run < 0) run = c;
            else if (!dark && run >= 0) { cv.fillRect(x + (quiet + run) * mod, y + (quiet + r) * mod, (c - run) * mod, mod, '#000000'); run = -1; }
        }
    }
    return w;
}

module.exports = { GO, span, cols, wide, fit, pager, row, big, num, signed, flow, fresh, STALE_MS, fmt, note, tag, chart, bars, diagPage, demoBadge, withAlpha, qr };
