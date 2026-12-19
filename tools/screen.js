'use strict';
/**
 * screen.js - pictures of an app as the car's whole centre display shows it with the Store's renderer: the kit's
 * header with the page tabs, the page and the slim bar (the full-screen layout), on iDrive 8 (2880 x 960: the app
 * area under the HMI's status bar, 0,76 2880 x 764) or iDrive 7 (1920 x 720).
 *
 *   node tools/screen.js dist/i4ev_charge preview/id8/i4ev_charge [--screen 2880x960] [steps...] [--set key=value ...]
 *
 * Steps as in kit/tools/preview.js: wait=<s>, render, a button (BTN_PAGE ...), and settings (opens the settings
 * sheet). Each render writes
 * <outDir>/screen-<n>.png: the frame the app sent the renderer last, drawn the way the renderer does (device =
 * logical x scale + offset, the header and bar in screen pixels); the HMI's own parts around it (its status bar,
 * on iDrive 7 the back arrow column) are grey. tools/screens.sh makes them for every app.
 *
 * The app runs on kit/tools/hu-stub.js with demo data; its renderer client writes its stream to /dev/null and tells
 * the kit the screen size given (MGU_RENDERD_SCREEN, kit/runtime/renderd.js), as the car's renderer would.
 */
const fs = require('fs');
const path = require('path');

const stage = path.resolve(process.argv[2] || 'dist/i4ev_charge');
const args = process.argv.slice(3);
const out = path.resolve(args[0] && !args[0].startsWith('--') && !/^(wait=|render$|[A-Z][A-Z0-9]*_)/.test(args[0]) ? args.shift() : 'preview/screen');
let size = '2880x960';
const sets = {}, steps = [];
for (let i = 0; i < args.length; i++) {
    if (args[i] === '--screen') size = args[++i];
    else if (args[i] === '--set') { const kv = args[++i].split('='); sets[kv[0]] = isNaN(Number(kv[1])) ? (kv[1] === 'true' ? true : kv[1] === 'false' ? false : kv[1]) : Number(kv[1]); }
    else steps.push(args[i]);
}
if (!/^\d+x\d+$/.test(size)) { console.error('--screen WxH, e.g. 2880x960 (iDrive 8) or 1920x720 (iDrive 7)'); process.exit(2); }
process.env.MGU_RENDERD_FILE = '/dev/null';
process.env.MGU_RENDERD_SCREEN = size;
fs.mkdirSync(out, { recursive: true });

const kit = path.join(stage, 'source', 'javascript', 'kit');
const { RenderClient } = require(path.join(kit, 'renderd'));
const R = require(path.join(kit, 'record'));
const { Canvas, rgba } = require(path.join(kit, 'canvas'));
const { headUnit } = require(path.join(__dirname, '..', 'kit', 'tools', 'hu-stub'));

// what the app sends the renderer: the last frame in its placement
let last = null;
const sendFrame = RenderClient.prototype.frame;
RenderClient.prototype.frame = function (r) {
    if (this.placement) last = { pl: Object.assign({}, this.placement), screen: Object.assign({}, this.screen), words: new Uint32Array(r.words()) };
    return sendFrame.call(this, r);
};

const HMI_GREY = [42, 45, 51, 255];

/** A Canvas drawn on through a transform: screen px = v * s + (ox, oy). */
class Xf {
    constructor(real) { this.real = real; this.s = 1; this.ox = 0; this.oy = 0; }
    set(s, ox, oy) { this.s = s; this.ox = ox; this.oy = oy; }
    X(x) { return x * this.s + this.ox; }
    Y(y) { return y * this.s + this.oy; }
    P(pts) { return pts.map((p) => [this.X(p[0]), this.Y(p[1])]); }
    fillRect(x, y, w, h, c) { this.real.fillRect(this.X(x), this.Y(y), w * this.s, h * this.s, c); }
    gradientRect(x, y, w, h, st) { this.real.gradientRect(this.X(x), this.Y(y), w * this.s, h * this.s, st); }
    card(x, y, w, h, r, st) { this.real.card(this.X(x), this.Y(y), w * this.s, h * this.s, r * this.s, st); }
    roundRect(x, y, w, h, r, c) { this.real.roundRect(this.X(x), this.Y(y), w * this.s, h * this.s, r * this.s, c); }
    strokeRoundRect(x, y, w, h, r, lw, c) { this.real.strokeRoundRect(this.X(x), this.Y(y), w * this.s, h * this.s, r * this.s, lw * this.s, c); }
    rampRect(x, y, w, h, r, st, sx, sw) {
        this.real.rampRect(this.X(x), this.Y(y), w * this.s, h * this.s, r * this.s, st, sx === undefined ? sx : this.X(sx), sw === undefined ? sw : sw * this.s);
    }
    arc(cx, cy, r0, r1, a0, a1, c, o) { this.real.arc(this.X(cx), this.Y(cy), r0 * this.s, r1 * this.s, a0, a1, c, o); }
    line(xa, ya, xb, yb, w, c) { this.real.line(this.X(xa), this.Y(ya), this.X(xb), this.Y(yb), w * this.s, c); }
    quad(pts, c) { this.real.convex(this.P(pts), c); }
    triangle(pts, c) { this.real.convex(this.P(pts), c); }
    fillPolys(polys, c) { this.real.fillPolys(polys.map((q) => this.P(q)), c); }
    drawImage(src, sw, sh, x, y, w, h) { this.real.drawImage(src, sw, sh, this.X(x), this.Y(y), w * this.s, h * this.s); }
    blit(src, x, y) { this.drawImage(src.d, src.w, src.h, x, y, src.w, src.h); }
    _blit(f, gx, gy, gw, gh, dx, dy, k, c) { this.real._blit(f, gx, gy, gw, gh, this.X(dx), this.Y(dy), k * this.s, c); }
}

/** The renderer's drawing of a frame (record.js play(), with its transforms, clears and cached layers). */
function draw(fr) {
    const pl = fr.pl, real = new Canvas(fr.screen.w, fr.screen.h).clear(HMI_GREY);
    const cv = new Xf(real);
    cv.set(pl.scale, pl.x + (pl.ox || 0), pl.y + (pl.oy || 0));
    run(fr.words, cv, real, pl, null);
    return real;
}

/**
 * Play words on cv (Xf). layer: null for the frame (a clear covers the surface; see-through shows the HMI), else
 * the cached layer being drawn ({ w, h }: a clear only starts its texture).
 */
function run(words, cv, real, pl, layer) {
    const OP = R.OP, u = words instanceof Uint32Array ? words : new Uint32Array(words);
    const f = new Float32Array(u.buffer, u.byteOffset, u.length);
    const base = { s: cv.s, ox: cv.ox, oy: cv.oy };
    let alpha = 1, clip = null, i = 0;
    const col = (v) => { const a = R.unpack(v); if (alpha < 1) a[3] = Math.round(a[3] * alpha); return a; };
    while (i < u.length) {
        const op = u[i++];
        switch (op) {
        case OP.CLEAR: {
            const c = rgba(R.unpack(u[i])), see = c[3] === 0; i += 1;
            if (layer) { if (!see) cv.fillRect(0, 0, layer.w, layer.h, c); break; }
            if (clip) real.fillRect(cv.X(clip[0]), cv.Y(clip[1]), clip[2] * cv.s, clip[3] * cv.s, see ? HMI_GREY : c);
            else real.fillRect(pl.x, pl.y, pl.w, pl.h, see ? HMI_GREY : c);
            break;
        }
        case OP.RECT: cv.fillRect(f[i], f[i + 1], f[i + 2], f[i + 3], col(u[i + 4])); i += 5; break;
        case OP.GRAD: case OP.CARD: {
            const card = op === OP.CARD, x = f[i], y = f[i + 1], w = f[i + 2], h = f[i + 3], r = card ? f[i + 4] : 0;
            const k = u[i + (card ? 5 : 4)]; i += card ? 6 : 5;
            const st = [];
            for (let s = 0; s < k; s++) st.push([f[i + s * 2], col(u[i + s * 2 + 1])]);
            i += k * 2;
            if (card) cv.card(x, y, w, h, r, st); else cv.gradientRect(x, y, w, h, st);
            break;
        }
        case OP.RRECT: cv.roundRect(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], col(u[i + 5])); i += 6; break;
        case OP.RSTROKE: cv.strokeRoundRect(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5], col(u[i + 6])); i += 7; break;
        case OP.RAMPRECT: cv.rampRect(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], R.rampList[u[i + 5]] || ['#fff'], f[i + 6], f[i + 7]); i += 8; break;
        case OP.ARC: {
            const flags = u[i + 7], o = { round: !!(flags & 1) };
            if (flags & 2) { o.ramp = R.rampList[u[i + 8]]; o.rampFrom = f[i + 9]; o.rampTo = f[i + 10]; }
            cv.arc(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5], col(u[i + 6]), o);
            i += 11; break;
        }
        case OP.LINE: cv.line(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], col(u[i + 5])); i += 6; break;
        case OP.QUAD: cv.quad([[f[i], f[i + 1]], [f[i + 2], f[i + 3]], [f[i + 4], f[i + 5]], [f[i + 6], f[i + 7]]], col(u[i + 8])); i += 9; break;
        case OP.TRIS: {
            const k = u[i++], tris = [];
            let one = k > 1, sgn = 0;
            for (let t = 0; one && t < k; t++) {
                const b = i + t * 9, q = [[f[b], f[b + 1]], [f[b + 3], f[b + 4]], [f[b + 6], f[b + 7]]];
                const ar = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
                const sg = ar > 1e-9 ? 1 : ar < -1e-9 ? -1 : 0;
                if (u[b + 2] !== u[i + 2] || u[b + 5] !== u[i + 2] || u[b + 8] !== u[i + 2] || (sg && sgn && sg !== sgn)) one = false;
                if (sg) sgn = sg;
                tris.push(q);
            }
            if (one) { cv.fillPolys(tris, col(u[i + 2])); i += k * 9; break; }
            for (let t = 0; t < k; t++) {
                const b = i + t * 9;
                cv.triangle([[f[b], f[b + 1]], [f[b + 3], f[b + 4]], [f[b + 6], f[b + 7]]], col(u[b + 2]));
            }
            i += k * 9; break;
        }
        case OP.GLYPHS: {
            const fo = R.atlasById(u[i]), c = col(u[i + 1]), k = u[i + 2]; i += 3;
            if (fo) for (let g = 0; g < k; g++) {
                const b = i + g * 8, gw = f[b + 6] - f[b + 4], gh = f[b + 7] - f[b + 5];
                cv._blit(fo, f[b + 4], f[b + 5], gw, gh, f[b], f[b + 1], f[b + 2] / gw, c);
            }
            i += k * 8; break;
        }
        case OP.LAYER: {
            // the renderer draws a layer once into a texture at the frame's scale and puts it here: its own ops
            const L = R.layerById.get(u[i]);
            if (L) {
                const keep = { s: cv.s, ox: cv.ox, oy: cv.oy };
                cv.set(cv.s, cv.X(f[i + 1]), cv.Y(f[i + 2]));
                run(L.words, cv, real, pl, { w: L.w, h: L.h });
                cv.set(keep.s, keep.ox, keep.oy);
            }
            i += 3; break;
        }
        case OP.IMAGE: { const im = R.imageById.get(u[i]); if (im) cv.drawImage(im.data, im.w, im.h, f[i + 2], f[i + 3], f[i + 4], f[i + 5]); i += 6; break; }
        case OP.CLIP: clip = [f[i], f[i + 1], f[i + 2], f[i + 3]]; i += 4; break;
        case OP.NOCLIP: clip = null; break;
        case OP.ALPHA: alpha = f[i]; i += 1; break;
        case OP.XF: if (f[i] > 0) cv.set(f[i], pl.x + f[i + 1], pl.y + f[i + 2]); else cv.set(base.s, base.ox, base.oy); i += 3; break;
        default: console.warn('screen: unknown op ' + op); return;
        }
    }
}

let n = 0;
const write = () => {
    if (!last) throw new Error('No frame for the renderer yet');
    const file = path.join(out, 'screen-' + (n++) + '.png');
    fs.writeFileSync(file, draw(last).png());
    console.log('screen', file, JSON.stringify({ scale: last.pl.scale, ox: last.pl.ox, oy: last.pl.oy, w: last.pl.w, h: last.pl.h }));
};

const hu = headUnit(stage, { dataDir: out, fresh: true, sets, image: async () => {}, log: { info: () => {}, warn: console.warn, error: console.error, debug: () => {} } });
hu.start();
setTimeout(async () => {
    for (const s of steps) {
        if (/^wait=/.test(s)) { await new Promise((r) => setTimeout(r, Number(s.slice(5)) * 1000)); continue; }
        if (s === 'render') { await hu.loopFn(); write(); continue; }
        if (s === 'settings') {
            // the settings sheet, as the kit opens it from the header's Settings tab (mgu.js)
            if (!hu.display.tabInfo) await hu.loopFn();
            const { listSheet } = require(path.join(kit, 'sheet'));
            const layout = hu.settings.item('layout');
            if (layout && size === '2880x960') layout.hidden = true;
            const sheet = listSheet(hu.settings, null, { version: hu.spec.version,
                extra: () => [{ label: 'QR log', value: 'The app\'s log as codes to photograph' }] });
            sheet.settings = true;
            if (!hu.display.openSheet(sheet)) throw new Error('Settings sheet unavailable');
            await new Promise((r) => setTimeout(r, 300));
            continue;
        }
        if (!hu.handlers[s]) throw new Error('No handler for ' + s);
        await hu.handlers[s]({ row: 0 });
        await new Promise((r) => setTimeout(r, 300));
    }
    setTimeout(() => process.exit(0), 300);
}, 1500);
