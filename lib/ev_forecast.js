'use strict';
// A local forecast shared by the centre display and the standalone developer demo.
const { isNum, clamp } = require('./ev_core');
const M = require('./ev_model');
const r1 = (x) => Math.round(x * 10) / 10;

/** [[minutes, soc, kW], ...] from soc now to 100 %, every 2 % (and the start). o: { battery, usable, grid, peak, ac }. */
function forecast(soc, cellT, kwNow, o) {
    o = o || {};
    if (!isNum(soc) || !isNum(kwNow) || kwNow < 0.5) return null;
    const pts = [[0, r1(soc), r1(kwNow)]];
    if (soc >= 99.9) return pts;
    const bat = M.BATTERIES[o.battery] || M.BATTERIES['83.9'];
    const kwhPct = (isNum(o.usable) && o.usable > 0 ? o.usable : bat.usable) / 100;
    const opt = { battery: o.battery, grid: o.grid };
    let t = isNum(cellT) ? cellT : 25, min = 0, s = soc;
    const f = o.ac ? 1 : clamp(kwNow / Math.max(1, M.expectKw(soc, t, opt)), 0.3, 1.3);
    const cap = isNum(o.peak) && o.peak > 5 ? o.peak : Infinity;
    while (s < 100) {
        const next = Math.min(100, Math.floor(s) + 1), mid = (s + next) / 2;
        const kw = o.ac ? Math.max(0.5, kwNow * (mid > 95 ? 0.6 : 1)) : Math.max(1, Math.min(cap, M.expectKw(mid, t, opt) * f));
        const h = kwhPct * (next - s) / kw;
        min += h * 60;
        if (!o.ac && t < 35) t = Math.min(35, t + 0.025 * kw * h * 3600 / 600 + (t < 20 ? M.HEAT_CHARGING * h * 60 : 0));
        s = next;
        if (s % 2 === 0 || s === 100) pts.push([r1(min), s, r1(kw)]);
    }
    return pts;
}

/** Minutes until soc reaches target on a forecast, or null. */
function minutesTo(fc, target) {
    if (!fc || !fc.length || !isNum(target)) return null;
    if (fc[0][1] >= target) return 0;
    for (let i = 1; i < fc.length; i++) {
        const a = fc[i - 1], b = fc[i];
        if (b[1] >= target) return a[0] + (b[0] - a[0]) * (target - a[1]) / (b[1] - a[1]);
    }
    return null;
}

module.exports = { forecast, minutesTo };
