'use strict';
/**
 * ev_hv.js - the high-voltage battery and a few other values, read with UDS ReadDataByIdentifier (0x22)
 * over the head unit's own diagnostic link (kit/diag.js, kit/dids.js).
 *
 * Made for BMW's fifth-generation eDrive (i4 G26, iX3 G08, iX): the battery unit SME answers at 0x07.
 * Every value has a list of candidates; the first that answers with a plausible number wins and is
 * asked first next time (fourth-generation identifiers come after the fifth-generation ones). The
 * candidates can be changed per car in app.json "config.hv" (merged over DEFAULTS by key).
 *
 * Sources of the identifiers and scalings: the OBDb captures of the iX3, the iX and the i4
 * (github.com/OBDb/BMW-iX3, BMW-iX, BMW-i4; CC BY-SA 4.0) and idrive7-apps' eDrive (MIT). The i4's has the
 * battery unit's E5CE, E54D, E561, E5C7, DDC0, DDBF and the charging unit's DEF7 as these ask them; E561 there
 * only from its last two bytes (Hv.ext16 reads either). The current's direction is learned (learnSign,
 * learnTrend). The Diagnostics page of each app shows every raw reply.
 *
 *   const hv = new Hv(signals, log, spec.config && spec.config.hv);
 *   await hv.init();
 *   const p = await hv.power();      // { kw, v, a, t }: kw + = the battery gives power, - = it takes it
 *   const s = await hv.value('soc'); // number or null
 *   const e = await hv.group('energy');   // { stored, cap } or null
 */
const { Diag, hex } = require('./kit/diag');
const { DidReader } = require('./kit/dids');
const { linkQueue } = require('./ev_link');
const { isNum } = require('./ev_core');

const SME = 7, KOMBI = 96, LIM = 20;
// learnTrend: the charge level has to move this much (kWh) for the current's direction; readings further apart end its window
const TREND_KWH = 0.3, TREND_GAP_MS = 120000;

/** Candidates per value. Numbers are decimal (JSON): ecu 96 = 0x60 (instrument cluster), 20 = 0x14 (charging unit). */
const DEFAULTS = {
    ecu: SME,
    // kW out of the battery = V x A / 1000 x powerSign. E561 / DD69 count + into the battery (charging, regen).
    powerSign: -1,
    soc: [
        { did: 'E5CE', bytes: 2, factor: 0.01, min: 0, max: 100, note: 'fifth generation: charge in 0.01 %' },
        { did: 'DDBC', bytes: 2, factor: 0.1, min: 0.5, max: 100, note: 'fourth generation (the iX3 answers zero here)' },
    ],
    energy: [
        { did: 'E5C7', fields: {
            stored: { bytes: 2, factor: 0.01, offset: -50, min: -2, max: 200 },
            cap: { at: 2, bytes: 2, factor: 0.01, offset: -50, min: 10, max: 200 } },
        note: 'energy stored now and usable capacity, kWh' },
    ],
    volt: [
        { did: 'E54D', timeoutMs: 900, bytes: 2, factor: 0.01, min: 150, max: 500, note: 'pack voltage, fifth generation (iX)' },
        { did: 'DD68', timeoutMs: 900, bytes: 2, factor: 0.01, min: 150, max: 500, note: 'pack voltage, fourth generation' },
        { did: 'DDB4', timeoutMs: 900, bytes: 2, factor: 0.01, min: 150, max: 500 },
    ],
    amp: [
        // E561: 4 bytes, one 32-bit value on the iX3 (OBDb); for the i4 and the iX OBDb reads only the last two (16 bits).
        // ext16: the 32-bit value while it is in range, else only the last two bytes (Hv.ext16)
        { did: 'E561', timeoutMs: 900, bytes: 4, factor: 0.01, signed: true, ext16: true, min: -1000, max: 1000, note: 'pack current, + into the battery' },
        { did: 'DD69', timeoutMs: 900, bytes: 4, factor: 0.01, signed: true, min: -1000, max: 1000 },
    ],
    temp: [
        { did: 'DDC0', fields: {
            min: { bytes: 2, factor: 0.01, signed: true, min: -40, max: 80 },
            max: { at: 2, bytes: 2, factor: 0.01, signed: true, min: -40, max: 80 },
            avg: { at: 4, bytes: 2, factor: 0.01, signed: true, min: -40, max: 80 } },
        note: 'cell temperatures: lowest, highest, average (the average on the iX)' },
    ],
    cellV: [
        { did: 'E553', fields: { min: { bytes: 2, factor: 0.001, min: 2.5, max: 4.4 }, max: { at: 2, bytes: 2, factor: 0.001, min: 2.5, max: 4.4 } } },
        { did: 'DDBF', fields: { min: { bytes: 2, factor: 0.001, min: 2.5, max: 4.4 }, max: { at: 2, bytes: 2, factor: 0.001, min: 2.5, max: 4.4 } } },
    ],
    odo: [
        { ecu: KOMBI, did: 'D10D', bytes: 4, min: 0, max: 2000000, note: 'odometer, km (confirmed on the i4)' },
    ],
    dcPlug: [
        { ecu: LIM, did: 'DEF7', at: 3, bytes: 1, min: 0, max: 1, note: 'DC plug connected (charging unit)' },
    ],
};

/** Values in app.json config.hv replace the default's list of that name (or a number like powerSign). */
function merge(cfg) {
    const out = {};
    Object.keys(DEFAULTS).forEach((k) => { out[k] = DEFAULTS[k]; });
    Object.keys(cfg || {}).forEach((k) => { if (k !== 'comment') out[k] = cfg[k]; });
    return out;
}

class Hv {
    constructor(signals, log, cfg) {
        this.log = log;
        this.cfg = merge(cfg);
        this.diag = new Diag(signals, log);
        this.diag.quiet = true;
        this.diag.busyLog = false;
        this.reader = new DidReader(this.diag, { ecu: this.cfg.ecu });
        this.exclusive = linkQueue(log);
        this.fails = {};
        this.last = {};              // name -> { v, t }
        this.sign = null;            // learned or set: +1 / -1 (null: cfg.powerSign)
        this.signHow = null;         // how it was learned: 'charge' (a DC charge), 'drive', 'level' (the charge level's trend)
        this.signVotes = { driveSum: 0, driveN: 0, chargeSum: 0, chargeN: 0 };
        this.trendW = null;          // learnTrend's window
        this.volt = null;            // last pack voltage { v, t }
        this.amp16 = false;          // E561's first two bytes turned out to be something else: only the last two count
        this.amp16n = 0;             // (how often they were: out of range as one 32-bit value)
        this.reads = 0;
        this.lastOk = 0;             // when a value last answered
    }

    init() { return this.diag.init(); }
    get available() { return !!this.diag.available; }

    /** The candidates that answered, to remember across starts (pick) and put back with usePick(). */
    get pick() { return Object.assign({}, this.reader.pick); }
    usePick(p) { Object.assign(this.reader.pick, p || {}); }

    /** A value that failed 3 times in a row is asked again only every retryMs (a unit that is not there holds the link for its timeout). */
    due(name, retryMs) {
        const f = this.fails[name];
        return !f || f.n < 3 || Date.now() - f.t > (retryMs || 60000);
    }
    counted(name, v) {
        if (v === null) this.fails[name] = { n: (this.fails[name] ? this.fails[name].n : 0) + 1, t: Date.now() };
        else { delete this.fails[name]; this.last[name] = { v, t: Date.now() }; this.lastOk = Date.now(); }
        return v;
    }

    /** One plain value by name (soc, odo, dcPlug, ...): number or null. */
    async value(name, urgent) {
        const list = this.cfg[name] || [];
        if (!list.length || !this.available || !this.due(name)) return null;
        this.reads++;
        const v = await this.exclusive(() => this.readList(name, list), urgent, name);
        return this.counted(name, v);
    }

    /** A value's candidates in turn, starting with the one that answered last (as DidReader.value, with ext16). */
    async readList(name, list) {
        const pick = this.reader.pick, start = pick[name] || 0;
        for (let k = 0; k < list.length; k++) {
            const i = (start + k) % list.length, v = await this.readOne(list[i]);
            if (v !== null) { pick[name] = i; return v; }
        }
        return null;
    }

    /** One candidate: DidReader.read, or for ext16 its 4 bytes as Hv.ext16 reads them (raws then show that value). */
    async readOne(c) {
        if (!c.ext16) return this.reader.read(c);
        if (await this.reader.read(Object.assign({}, c, { min: null, max: null })) === null) return null;
        const r = this.reader.raws[this.reader.key(c)];
        const bytes = r.bytes.split(' ').map((x) => parseInt(x, 16));
        const x = Hv.ext16(bytes, c, this.amp16);
        if (x && x.word && !this.amp16 && ++this.amp16n >= 3) {
            this.amp16 = true;
            if (this.log) this.log.info(c.did + ': the first two bytes are not part of the current: only the last two from now on');
        }
        const v = x ? x.v : null;
        r.value = v;
        if (v === null || (c.min != null && v < c.min) || (c.max != null && v > c.max)) { r.ok = false; r.why = 'out of range'; return null; }
        return v;
    }

    /**
     * A current in 4 bytes from 0x62 on (E561): { v, word }. One signed 32-bit value (the iX3, OBDb), as long as that is
     * within the candidate's min..max; else only the last two bytes (16 bits signed, as OBDb reads it for the i4 and the
     * iX: the first two are then something else), word: true. The two agree up to 327 A either way. only16: the first
     * two bytes were seen not to belong to the current before (Hv.readOne: three times), so only the last two count.
     */
    static ext16(bytes, c, only16) {
        const at = 3 + (c.at || 0), f = c.factor == null ? 1 : c.factor;
        if (bytes.length < at + 4) return null;
        const hi = bytes[at] * 256 + bytes[at + 1], lo = bytes[at + 2] * 256 + bytes[at + 3];
        const v16 = (lo >= 0x8000 ? lo - 0x10000 : lo) * f;
        if (only16) return { v: v16, word: true };
        const v32 = ((hi >= 0x8000 ? hi - 0x10000 : hi) * 65536 + lo) * f;
        if ((c.min == null || v32 >= c.min) && (c.max == null || v32 <= c.max)) return { v: v32, word: false };
        return { v: v16, word: true };
    }

    /**
     * One candidate with several fields in one reply ({ did, fields: { name: { at, bytes, factor, ... } } }):
     * { field: value } (a field outside its min..max, or missing from a short reply: null), or null.
     */
    async readFields(c) {
        const names = Object.keys(c.fields || {});
        if (!names.length) return null;
        const p = Object.assign({ ecu: c.ecu, did: c.did, timeoutMs: c.timeoutMs }, c.fields[names[0]]);
        const v0 = await this.reader.read(p);
        if (v0 === null) return null;
        const r = this.reader.raws[this.reader.key(p)];
        const bytes = r.bytes.split(' ').map((x) => parseInt(x, 16)), out = {};
        names.forEach((k, i) => {
            if (i === 0) { out[k] = v0; return; }
            out[k] = Hv.field(bytes, c.fields[k]);
        });
        return out;
    }

    /** A field's value from a positive 0x22 reply (bytes from 0x62 on), or null. */
    static field(bytes, f) {
        const at = 3 + (f.at || 0), n = f.bytes || 1;
        if (bytes.length < at + n) return null;
        let raw = 0;
        for (let j = 0; j < n; j++) raw = raw * 256 + bytes[at + j];
        if (f.signed && raw >= Math.pow(2, 8 * n - 1)) raw -= Math.pow(2, 8 * n);
        const v = raw * (f.factor == null ? 1 : f.factor) + (f.offset || 0);
        return (f.min != null && v < f.min) || (f.max != null && v > f.max) ? null : v;
    }

    /** A group of fields by name (energy, temp, cellV): { field: value } or null, starting with the candidate that answered last. */
    async group(name, urgent) {
        const list = this.cfg[name] || [];
        if (!list.length || !this.available || !this.due(name)) return null;
        this.reads++;
        const pick = this.reader.pick;
        const v = await this.exclusive(async () => {
            const start = pick[name] || 0;
            for (let k = 0; k < list.length; k++) {
                const i = (start + k) % list.length, r = await this.readFields(list[i]);
                if (r) { pick[name] = i; return r; }
            }
            return null;
        }, urgent, name);
        return this.counted(name, v);
    }

    /** +1 or -1: kW out of the battery = V x A / 1000 x this. */
    powerSign() { return this.sign || this.cfg.powerSign || -1; }

    /**
     * The battery's power now: { kw (+ = gives power), v, a, t } or null. The current every call, the voltage
     * at most every voltMs (it moves slowly; under load it sags, so not much older than a few seconds).
     */
    async power(urgent, voltMs) {
        const a = await this.value('amp', urgent !== false);
        if (a === null) return null;
        const maxAge = voltMs == null ? 4000 : voltMs;
        if (!this.volt || Date.now() - this.volt.t > maxAge) {
            const v = await this.value('volt', urgent !== false);
            if (v !== null) this.volt = { v, t: Date.now() };
        }
        if (!this.volt) return null;
        const raw = this.volt.v * a / 1000;
        return { kw: raw * this.powerSign(), raw, v: this.volt.v, a, t: Date.now() };
    }

    /**
     * Learn the current's direction from what the car does, unless set: standing with more than 12 kW is
     * charging (into the battery); driving for half an hour takes power out of it on balance. raw = V x A / 1000
     * as read. Returns the sign once it is known from this (else null).
     */
    vote(raw, speed) {
        if (!isNum(raw) || !isNum(speed)) return null;
        const s = this.signVotes;
        if (speed < 0.5 && Math.abs(raw) > 12) { s.chargeSum += raw; s.chargeN++; }
        else if (speed > 20) { s.driveSum += raw; s.driveN++; }
        // charging: raw's sign is "into"; out is the other way round
        if (s.chargeN >= 30) return Math.abs(s.chargeSum / s.chargeN) > 12 ? (s.chargeSum > 0 ? -1 : 1) : null;
        if (s.driveN >= 1800 && Math.abs(s.driveSum / s.driveN) > 1.5) return s.driveSum > 0 ? 1 : -1;
        return null;
    }

    /** The direction to use: setting mode ('auto' | 'normal' | 'reversed') and the sign learned before (or null). */
    applySign(mode, learned) {
        const base = this.cfg.powerSign || -1;
        this.sign = mode === 'normal' ? base : mode === 'reversed' ? -base : learned || null;
        this.signFixed = mode === 'normal' || mode === 'reversed' || !!learned;
        this.trendW = null;
    }

    /**
     * Auto mode: learn the direction from a power() reading at speed (km/h). Returns the sign when it has just
     * been learned (p.kw is turned round to it), else null.
     */
    learnSign(p, speed) {
        if (this.signFixed || !p) return null;
        const s = this.vote(p.raw, isNum(speed) ? speed : 0);
        if (!s) return null;
        this.sign = s; this.signFixed = true; this.signHow = isNum(speed) && speed > 20 ? 'drive' : 'charge';
        p.kw = p.raw * s;
        if (this.log) this.log.info('battery current direction learned: ' + s);
        return s;
    }

    /**
     * Auto mode: learn the direction from the charge level. It rises while the battery takes power in and falls
     * while it gives power out, so once it has moved TREND_KWH (x the battery's kWh) with the readings since then
     * adding up to about as much (0.4 to 2.5 times: a level that jumped is not taken), the direction is the one that
     * makes those readings go the same way. Unlike vote() this works at an AC charger (11 kW, under its 12 kW) and
     * on any drive. p: a power() reading; soc: the charge level now (%); cap: usable kWh (else 80). Returns the
     * sign when it has just been learned (p.kw is turned round to it), else null.
     */
    learnTrend(p, soc, cap, t) {
        if (this.signFixed || !p || !isNum(p.raw)) return null;
        t = isNum(t) ? t : Date.now();
        let w = this.trendW;
        // a new window: at the start, after a pause in the readings, or until the charge level is known
        if (!w || t <= w.t || t - w.t > TREND_GAP_MS || !isNum(w.soc0)) w = this.trendW = { t, soc0: isNum(soc) ? soc : null, e: 0, n: 0 };
        else { w.e += p.raw * (t - w.t) / 3600000; w.n++; w.t = t; }
        if (!isNum(soc) || w.n < 8) return null;
        const moved = (soc - w.soc0) / 100 * (isNum(cap) && cap > 10 ? cap : 80);
        if (Math.abs(moved) < TREND_KWH) return null;
        this.trendW = null;                                     // a new window, whatever this one says
        const ratio = Math.abs(w.e) / Math.abs(moved);
        if (ratio < 0.4 || ratio > 2.5) return null;
        // moved > 0: energy went in, and kW out (raw x sign) has to be negative then
        const s = (moved > 0) === (w.e > 0) ? -1 : 1;
        this.sign = s; this.signFixed = true; this.signHow = 'level';
        p.kw = p.raw * s;
        if (this.log) this.log.info('battery current direction learned from the charge level (' + (moved > 0 ? '+' : '') + moved.toFixed(2) + ' kWh, readings ' + w.e.toFixed(2) + ' kWh): ' + s);
        return s;
    }

    /** Every value's last raw reply, for a Diagnostics page: [{ key, label, ok, bytes, why, value, t }]. */
    raws() {
        const r = this.reader.raws;
        return Object.keys(r).sort().map((k) => {
            const ecu = Number(k.split(':')[0]);
            return Object.assign({ key: k, label: '0x' + hex(ecu) + ' ' + k.split(':')[1] }, r[k]);
        });
    }
}

module.exports = { Hv, DEFAULTS, merge, SME, KOMBI, LIM };
