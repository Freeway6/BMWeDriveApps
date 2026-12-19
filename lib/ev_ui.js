'use strict';
/**
 * Shared instruments, charts, lists, actions and navigation for all four apps.
 * The iDrive 8 renderer adds space at the sides of the 1600 x 520 canvas.
 *
 *   const pg = pager(ctx, () => ['live', 'curve', 'log'], NAMES, render);
 *   pg.page() -> 'live'      pg.header(cv, t, [badge])      pg.turn(2)
 */
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const { isNum, when, fmt, dur, clamp } = require('./ev_core');
const QR = require('./kit/qr');

const GO = '#46e7ae';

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

/** Table columns (G.table) made for a table base px wide, widened in step to one w px wide. */
function fit(columns, base, w) {
    const k = w > base ? w / base : 1;
    return columns.map((c) => Object.assign({}, c, { w: Math.round(c.w * k) }));
}

const num = (v, d, unit) => (isNum(v) ? fmt(v, d) + (unit ? ' ' + unit : '') : '--');
const minutes = (m) => !isNum(m) || m < 0 ? '--' : m < 0.5 ? '< 1 min' : dur(m * 60000);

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
const staleAfter = (interval) => Math.max(STALE_MS, (interval || 0) * 1500);
function fresh(v, now, interval) {
    if (!v || v.demo || !v.link) return null;
    if (!v.readT) return ['noch keine Werte', true];
    const ms = Math.max(0, (now || Date.now()) - v.readT), age = ms < 60000 ? Math.round(ms / 1000) + ' s' : dur(ms);
    return ms <= staleAfter(interval) ? ['gelesen vor ' + age, false] : ['seit ' + age + ' keine Werte', true];
}
const signed = (v, d, unit) => (isNum(v) ? (v > 0 ? '+' : '') + fmt(v, d) + (unit ? ' ' + unit : '') : '--');


/** A saved theme keeps its accent. Use brighter secondary type on the dark panel backgrounds. */
function theme(t) {
    return Object.assign({}, t, {
        dim: t.name === 'Night Amber' ? '#d3b688' : t.name === 'eDrive Blau' ? t.dim : '#b2bdcc',
        link: t.name === 'Night Amber' ? t.accent2 : t.cold,
    });
}

/** Fit using the very atlas the renderer will use. A long fault message cannot run into the next column. */
function text(cv, str, x, y, w, size, color, opts) {
    let s = String(str == null ? '--' : str);
    const measure = () => cv.textWidth(s, size, opts);
    const width = measure();
    if (width > w) {
        size = Math.max(Math.min(size, 19), Math.floor(size * w / width));
        if (measure() > w) {
            let lo = 0, hi = s.length;
            while (hi > lo) {
                const mid = Math.ceil((lo + hi) / 2);
                if (cv.textWidth(s.slice(0, mid) + '…', size, opts) <= w) lo = mid;
                else hi = mid - 1;
            }
            s = s.slice(0, lo) + '…';
        }
    }
    return cv.text(s, x, y, size, color, opts);
}

const bold = { font: 'bold' }, right = { align: 'right' }, center = { align: 'center' };
const boldRight = { font: 'bold', align: 'right' }, boldCenter = { font: 'bold', align: 'center' };

/** A full-height surface. The optional right side of the heading is reserved for status or controls. */
function panel(cv, t, col, title, reserved) {
    const sp = span(cv);
    const r = { x: col ? col.x : sp.x0 + 24, y: 44, w: col ? col.w : sp.w - 48, h: 468 + (cv.extra || 0) };
    cv.card(r.x, r.y, r.w, r.h, 16, [[0, t.panelTop], [1, t.panelBottom]]);
    cv.strokeRoundRect(r.x, r.y, r.w, r.h, 16, 1.5, t.panelEdge);
    if (title) text(cv, title, r.x + 28, r.y + 48, r.w - 56 - (reserved || 0), 31, t.text, bold);
    return r;
}

function heading(cv, t, r, value, color, width) {
    text(cv, value, r.x + r.w - 28, r.y + 46, width || r.w / 2, 24, color || t.dim, boldRight);
}

function row(cv, t, x, w, y, label, value, color) {
    const lw = text(cv, label, x, y, w * 0.49, 25, t.dim);
    text(cv, value, x + w, y, w - lw - 20, 28, color || (value === '--' ? t.dim : t.text), boldRight);
}

function note(cv, t, x, y, w, h, msg, color) {
    const lines = String(msg).split('\n');
    lines.forEach((s, i) => text(cv, s, x + w / 2, y + h / 2 + (i - (lines.length - 1) / 2) * 42 + 9,
        w - 52, i ? 25 : 31, i ? t.dim : color || t.text, i ? center : boldCenter));
}

/** Large readout with units on the baseline, bounded even for long times or negative values. */
function big(cv, t, x, y, w, value, unit, size, color) {
    const s = value == null ? '--' : String(value), opt = { font: 'num' };
    const u = unit && s !== '--' ? ' ' + unit : '';
    const us = Math.max(26, Math.round(size * 0.44));
    const uw = cv.textWidth(u, us, bold);
    const drawn = text(cv, s, x, y, w - uw, size, s === '--' ? t.dim : color || t.text, opt);
    if (u) cv.text(u, x + drawn, y, us, t.dim, bold);
}

/** Bottom strip of the main view. Each value stays with its label, also on the wide display. */
function stats(cv, t, r, data) {
    const y = r.y + r.h - 108, col = (r.w - 20) / data.length;
    cv.fillRect(r.x + 24, y, r.w - 48, 1.5, withAlpha(t.tick, 0.55));
    data.forEach((d, i) => {
        const x = r.x + 10 + col * i;
        if (i) cv.fillRect(x, y + 20, 1.5, 66, withAlpha(t.tick, 0.5));
        text(cv, d[0], x + col / 2, y + 36, col - 24, 23, t.dim, center);
        text(cv, d[1], x + col / 2, y + 80, col - 24, 35, d[1] === '--' ? t.dim : d[2] || t.text, boldCenter);
    });
}

/**
 * The same instrument footprint on each overview. Values are never inferred from the arc.
 * The white tick is a target, a comparison or zero. Zones use the same domain as the needle.
 */
function dial(cv, t, r, o) {
    const left = Math.round(r.w * 0.48);
    const cx = r.x + left / 2 + 5, cy = r.y + 218, radius = Math.min(148, Math.floor(left / 2) - 22);
    const a = (v) => -132 + 264 * clamp((v - o.min) / (o.max - o.min), 0, 1);
    const at = (deg, d) => [cx + d * Math.sin(deg * Math.PI / 180), cy - d * Math.cos(deg * Math.PI / 180)];
    const tick = (deg, d0, d1, width, c) => {
        const p = at(deg, d0), q = at(deg, d1);
        cv.line(p[0], p[1], q[0], q[1], width, c);
    };
    const c = o.color || t.link, has = isNum(o.value);
    const from = a(isNum(o.origin) ? o.origin : o.min), to = has ? a(o.value) : from;
    if (o.zones) {
        o.zones.forEach((z) => {
            if (a(z[1]) - a(z[0]) > 1) cv.arc(cx, cy, radius - 15, radius, a(z[0]) + 0.5, a(z[1]) - 0.5, withAlpha(z[2], 0.82));
        });
    } else {
        cv.arc(cx, cy, radius - 15, radius, -132, 132, t.track, { round: true });
        if (Math.abs(to - from) > 0.1) {
            cv.arc(cx, cy, radius - 15, radius, Math.min(from, to), Math.max(from, to), c,
                { round: true, ramp: [withAlpha(c, 0.48), c], rampFrom: from, rampTo: to });
        }
    }
    for (let i = 0; i <= 40; i++) {
        const major = i % 5 === 0;
        tick(-132 + i * 6.6, radius - (major ? 30 : 25), radius - 21, major ? 2.5 : 1.4, withAlpha(t.dim, major ? 0.88 : 0.55));
    }
    if (isNum(o.mark) && o.mark >= o.min && o.mark <= o.max) tick(a(o.mark), radius - 18, radius + 6, 4, '#ffffff');
    if (has) {
        const p = at(to, radius - 7.5);
        cv.circle(p[0], p[1], 10.5, t.bg);
        cv.circle(p[0], p[1], 7, '#ffffff');
    }
    text(cv, o.label, cx, cy - 48, 180, 24, t.dim, boldCenter);
    text(cv, has ? o.text : '--', cx, cy + 30, (radius - 32) * 2, 88, has ? t.text : t.dim, { align: 'center', font: 'num' });
    text(cv, o.unit, cx, cy + 67, 170, 27, has ? c : t.dim, boldCenter);
    if (o.detail) text(cv, o.detail, cx, cy + 117, radius * 1.25, 23, t.dim, center);
    const x = r.x + left + 18;
    return { x, w: r.x + r.w - 28 - x };
}

/** A visible, focusable action only when the renderer can actually route the tap. */
function action(cv, t, x, y, w, label, key, run, color, arrow) {
    if (!cv.own) return;
    const c = color || t.link, h = 56;
    cv.roundRect(x, y, w, h, 11, withAlpha(c, run ? 0.14 : 0.04));
    cv.strokeRoundRect(x, y, w, h, 11, 1.5, withAlpha(c, run ? 0.56 : 0.12));
    const ink = run ? c : withAlpha(t.dim, 0.55);
    // The vehicle font has no arrow glyphs. Draw chevrons with the same strokes as list targets.
    const side = !arrow ? 0 : arrow === 'left' || arrow === 'up' ? -1 : 1;
    if (side) {
        const cx = x + w / 2 + side * (w / 2 - 24), cy = y + h / 2;
        const vertical = arrow === 'up' || arrow === 'down';
        const dx = vertical ? 0 : side * 4, dy = vertical ? side * 4 : 0;
        cv.line(cx - dx - 2 * dy, cy - dy + 2 * dx, cx + dx, cy + dy, 3, ink);
        cv.line(cx + dx, cy + dy, cx - dx + 2 * dy, cy - dy - 2 * dx, 3, ink);
    }
    text(cv, label, x + w / 2 - 14 * side, y + 37, w - (side ? 56 : 24), 25, ink, boldCenter);
    if (run) cv.target(x, y, w, h, run, key, 11);
}


/** A small, always visible signal for simulated or missing data. Allow the chosen sampling period. */
function badges(v, status, interval) {
    if (v.demo) return [{ text: 'DEMO-DATEN', color: 'warn' }, status];
    if (!v.link) return [{ text: 'Keine Diagnose', color: 'warn' }];
    if (!v.readT) return [{ text: 'Warte auf Daten', color: 'warn' }];
    if (Date.now() - v.readT > staleAfter(interval)) return [{ text: 'Daten veraltet', color: 'warn' }];
    return [status];
}

/** Tabs and the native HMI commands share their callbacks. Scrolling belongs to the current page only. */
function pager(ctx, list, names, render) {
    let i = 0, scroll = null;
    const offsets = {}, actions = {};
    const page = () => { const pages = list(); if (i >= pages.length) i = 0; return pages[i]; };
    const turn = (n) => { const len = list().length; i = ((n % len) + len) % len; scroll = null; return render(); };
    ctx.ui.onClick('BTN_PAGE', () => { page(); return turn(i + 1); });
    ctx.ui.onClick('BTN_PREV', () => { page(); return turn(i - 1); });
    ctx.onTab(turn);
    ctx.onScroll((dy) => {
        if (!scroll || scroll.page !== page() || !dy) return false;
        const before = scroll.pos;
        scroll.pos = clamp(before + dy, 0, scroll.max * scroll.rh);
        offsets[scroll.page] = Math.round(scroll.pos / scroll.rh);
        return before !== scroll.pos;
    });
    // The full-screen renderer uses explicit targets. Other paths keep their hardware/HMI buttons.
    const actionIds = ctx.spec.screens[0].buttons.map((b) => b[0]).filter((id) => id === 'BTN_ACT' || id === 'BTN_PIN');
    actionIds.forEach((id) => {
        ctx.hideButton(id);
        ctx.ui.onClick(id, () => { const a = actions[id]; if (a && a.run) return a.run(); });
    });
    return {
        page, turn, render,
        command(id, label, run) {
            if (!actions[id] || actions[id].label !== label) ctx.ui.text(id, label);
            actions[id] = { label, run };
        },
        seek(name, first) { offsets[name] = Math.max(0, first); if (page() === name) scroll = null; },
        reveal(name, index) {
            const first = offsets[name] || 0;
            if (index < first || index >= first + HISTORY_ROWS) this.seek(name, index - Math.floor(HISTORY_ROWS / 2));
        },
        // Accumulate small finger deltas and snap to whole rows. A single move is not a whole row.
        window(total, count, rh) {
            const p = page(), max = Math.max(0, total - count), first = clamp(offsets[p] || 0, 0, max);
            offsets[p] = first;
            if (!scroll || scroll.page !== p || scroll.max !== max || scroll.rh !== rh) scroll = { page: p, pos: first * rh, max, rh };
            const go = (n) => { offsets[p] = clamp(n, 0, max); scroll = null; return render(); };
            return { first, last: Math.min(total, first + count), max,
                prev: first > 0 ? () => go(first - count) : null,
                next: first < max ? () => go(first + count) : null, top: () => go(0) };
        },
        header: (cv, t, items) => G.frame(cv, t, list().map((p) => names[p] || p), i, items || []),
    };
}

/** Column weights are relative. Headers and values use the same edges and retain the case of units. */
function table(cv, t, x, y, w, columns, rows, o) {
    o = o || {};
    const rh = o.rowH || 56, top = y + 38, unit = w / columns.reduce((n, c) => n + c[1], 0);
    let at = x;
    const cells = columns.map((col, k) => {
        const cw = unit * col[1], align = col[2] || (k ? 'right' : 'left');
        const cell = { x: at + (align === 'right' ? cw - 9 : align === 'center' ? cw / 2 : 9), w: cw - 18, align };
        at += cw;
        text(cv, col[0], cell.x, y + 24, cell.w, o.headerSize || 22, t.dim, { align, font: 'bold' });
        return cell;
    });
    cv.fillRect(x, top - 1, w, 1, withAlpha(t.tick, 0.6));
    rows.forEach((row, i) => {
        const y0 = top + i * rh, on = i === o.selected;
        if (on || i % 2) cv.fillRect(x, y0, w, rh, on ? withAlpha(t.sel, 0.18) : withAlpha(t.text, 0.045));
        if (on) cv.fillRect(x, y0, 4, rh, t.sel);
        row.forEach((d, j) => {
            const v = d && typeof d === 'object' ? d : { text: d }, c = cells[j], sz = v.size || o.size || 27;
            text(cv, v.text, c.x, y0 + rh / 2 + sz * 0.34, c.w, sz,
                v.color || (v.text === '--' ? t.dim : t.text), { align: c.align, font: v.bold ? 'bold' : 'label' });
        });
        if (cv.own && o.select) {
            const cx = x + w - 22, cy = y0 + rh / 2;
            cv.line(cx - 4, cy - 8, cx + 4, cy, 3, t.link);
            cv.line(cx + 4, cy, cx - 4, cy + 8, 3, t.link);
            cv.target(x, y0, w, rh, () => o.select(i), 'row-' + o.ids[i], 6);
        }
    });
}

/** Histories use six touch rows, a position indicator and explicit page controls in addition to dragging. */
const HISTORY_ROWS = 6;
function history(cv, t, pg, title, columns, items, makeRow, o) {
    o = o || {};
    const count = HISTORY_ROWS, many = items.length > count;
    const r = panel(cv, t, null, title, many ? 516 : 0);
    const rh = Math.floor((r.h - 120) / count), win = pg.window(items.length, count, rh);
    if (!items.length) {
        note(cv, t, r.x, r.y + 60, r.w, r.h - 60, o.empty);
        return win;
    }
    const shown = items.slice(win.first, win.last);
    const y = r.y + 68, x = r.x + 18, w = r.w - 48;
    if (many) {
        const end = r.x + r.w - 22;
        text(cv, (win.first + 1) + '–' + win.last + ' von ' + items.length, end - (cv.own ? 352 : 0), r.y + 46, 156, 23, t.dim, right);
        action(cv, t, end - 330, r.y + 9, 160, o.diag ? 'Zurück' : 'Neuere', 'prev', win.prev, null, 'up');
        action(cv, t, end - 160, r.y + 9, 160, o.diag ? 'Weiter' : 'Ältere', 'next', win.next, null, 'down');
        const h = rh * count, bh = Math.max(32, h * count / items.length);
        const bar = { x: r.x + r.w - 17, y: y + 38 + (h - bh) * win.first / win.max, w: 6, h: bh };
        cv.roundRect(bar.x, y + 38, bar.w, h, 3, t.track);
        cv.roundRect(bar.x, bar.y, bar.w, bar.h, 3, t.link);
        cv.scroll = { y: y + 38, bar };
    }
    const targets = cv.own && o.select;
    table(cv, t, x, y, w, targets ? columns.concat([['', 44]]) : columns, shown.map(makeRow), {
        rowH: rh, selected: o.selected == null ? -1 : o.selected - win.first,
        select: targets && ((i) => o.select(shown[i])), ids: shown.map((s) => s.id),
    });
    return win;
}

/** Replies and signal values share one list so even the last diagnosis is accessible. */
function diagPage(cv, t, pg, hv, live, extra) {
    const rows = (hv ? hv.raws() : []).map((s) => [s.label, s.ok ? fmt(s.value, 3) : '--', s.ok ? '' : { text: s.why || '', color: t.warn },
        { text: s.bytes || '', size: 20 }, when(s.t)]);
    if (!rows.length) rows.push(['Diagnose', '--', '', hv && hv.available ? 'Noch keine Antworten' : 'Keine Diagnoseverbindung', '']);
    const lines = [];
    if (hv) lines.push(['Stromrichtung', (hv.powerSign() > 0 ? '+1' : '-1') + (hv.sign ? ' (gelernt / eingestellt)' : ' (app.json)')], ['Abfragen', String(hv.reads)]);
    Object.keys((live && live.raw) || {}).forEach((k) => lines.push([k, live.raw[k]]));
    lines.concat(extra || []).forEach((l) => {
        const value = l[1] == null || l[1] === 'undefined' || l[1] === 'null' ? '--' : String(l[1]);
        rows.push([l[0], '', '', value, '']);
    });
    const win = history(cv, t, pg, 'Batterie und Fahrzeugsignale',
        [['Gerät / Signal', 236], ['Wert', 150], ['Status', 215], ['Antwort / Details', 765, 'left'], ['Zeit', 120]], rows, (s) => s, { diag: true });
    pg.command('BTN_ACT', win.next ? 'Weitere Werte' : 'Zum Anfang', win.next || win.top);
}


/** Line samples match the colours and dashes in the plot. */
function legend(cv, t, x, y, w, items) {
    const list = items.filter(Boolean);
    let sz = 23;
    const length = () => list.reduce((sum, d) => sum + cv.textWidth(d[0], sz) + 60, 0) - 20;
    while (sz > 18 && length() > w) sz--;
    const room = length();
    let xx = x + w - room;
    list.forEach((d) => {
        if (d[2]) {
            cv.fillRect(xx, y - 10, 12, 4, d[1]);
            cv.fillRect(xx + 18, y - 10, 12, 4, d[1]);
        } else cv.roundRect(xx, y - 11, 30, 5, 2.5, d[1]);
        xx += 60 + cv.text(d[0], xx + 40, y, sz, t.dim);
    });
}

/** Labelled, padded axes. Units go with the title or the tick labels, not on top of the last tick. */
function chart(cv, t, x, y, w, h, g) {
    const dec = (v) => fmt(v, Math.abs(v - Math.round(v)) < 1e-8 ? 0 : Math.abs(10 * v - Math.round(10 * v)) < 1e-8 ? 1 : 2);
    const ch = G.chart(cv, t, x, y, w, h, Object.assign({
        xFmt: dec, yFmt: dec, padLeft: 57, padRight: 38, padBottom: 36, padTop: 16, axisSize: 21,
    }, g));
    if (g.cursor && isNum(g.cursor[0]) && isNum(g.cursor[1])) {
        const xx = ch.X(g.cursor[0]), yy = ch.Y(g.cursor[1]);
        cv.fillRect(xx - 1, yy, 2, ch.py + ch.ph - yy, withAlpha(g.cursor[2], 0.6));
        cv.circle(xx, yy, 10, t.bg);
        cv.circle(xx, yy, 7, g.cursor[2]);
    }
    return ch;
}

/** Categorical bars with a common, signed scale and optional average line. */
function bars(cv, t, x, y, w, h, items, o) {
    o = o || {};
    const vals = items.map((i) => i.value).concat(o.mark).filter(isNum);
    const lo = o.min == null ? Math.min.apply(null, vals.concat(0)) : o.min;
    const hi = o.max == null ? Math.max.apply(null, vals.concat(1)) : o.max;
    const bottom = y + h - 74, top = y + 42, slot = w / items.length, bw = Math.min(115, slot * 0.57);
    const Y = (v) => bottom - (bottom - top) * clamp((v - lo) / (hi - lo), 0, 1);
    const base = Y(0);
    cv.fillRect(x, base, w, 2, withAlpha(t.tick, 0.8));
    items.forEach((it, i) => {
        const cx = x + slot * (i + 0.5);
        if (isNum(it.value)) {
            const c = it.color || t.link, end = Y(it.value), y0 = Math.min(end, base);
            cv.gradientRect(cx - bw / 2, y0, bw, Math.abs(end - base), [[0, withAlpha(c, 0.85)], [1, withAlpha(c, 0.25)]]);
            cv.fillRect(cx - bw / 2, end - 2, bw, 4, c);
        }
        text(cv, it.label, cx, bottom + 32, slot - 6, 25, t.text, boldCenter);
        if (it.sub) text(cv, it.sub, cx, bottom + 62, slot - 6, 21, t.dim, center);
    });
    if (isNum(o.mark)) {
        for (let d = 0; d < w; d += 24) cv.fillRect(x + d, Y(o.mark), Math.min(14, w - d), 2, withAlpha(t.text, 0.8));
    }
    items.forEach((it, i) => {
        const cx = x + slot * (i + 0.5), val = isNum(it.value), label = val ? it.text : '--';
        const yy = val ? Y(Math.max(0, it.value)) - 12 : base - 12;
        if (isNum(o.mark) && Y(o.mark) >= yy - 25 && Y(o.mark) <= yy + 4)
            cv.roundRect(cx - 44, yy - 26, 88, 33, 5, t.panelBottom);
        text(cv, label, cx, yy, slot - 10, 30, val ? t.text : t.dim, boldCenter);
    });
}

/**
 * A QR code of text at x, y, at most size wide (dark on white, with its 4-module quiet zone; error correction M, the
 * smallest version it fits in), each module whole pixels. Returns the width drawn. Rows of dark modules are drawn as
 * one rectangle each run (a few hundred calls rather than thousands).
 */
let lastQR = null;
function qr(cv, x, y, size, text, centered) {
    if (!lastQR || lastQR.text !== text) lastQR = { text, code: QR.encode(Buffer.from(String(text), 'utf8'), { ecl: 'M' }) };
    const code = lastQR.code;
    const n = code.size, quiet = 4, mod = Math.max(1, Math.floor(size / (n + 2 * quiet))), w = mod * (n + 2 * quiet);
    if (centered) { const delta = Math.floor((size - w) / 2); x += delta; y += delta; }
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

module.exports = {
    GO, span, cols, fit, pager, row, big, num, minutes, signed, flow, fresh, STALE_MS, fmt, note, chart, bars, diagPage, withAlpha, qr,
    theme, text, bold, right, center, boldCenter, boldRight, panel, heading, stats, dial, action, badges, table, history, legend,
};
