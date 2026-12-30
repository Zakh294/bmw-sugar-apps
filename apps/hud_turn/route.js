'use strict';
/**
 * route.js - whether what a source says may be drawn at all. On the road (2026-12-30) the arrow came on by itself with
 * no route set, blinked, and now and then pointed the wrong way for a moment. A manoeuvre is drawn only when it is
 *   - complete: a kind and a distance (a new step comes from Android Auto a moment before its metres);
 *   - live: its lines still come, and its distance runs down while the car drives;
 *   - steady: the same for SETTLE_MS, the one before it stays that long.
 * BMW's own sources count only while its navigation guides. Plain Node 8.
 */
const { keyOf } = require('./passage');

const SETTLE_MS = 700;
const SILENT_MS = 10000;    // Android Auto writes about once a second on the move
const STUCK_M = 150;        // driven this far with the same distance shown: no route is being followed

const fromPhone = (m) => /^(aa|phone|tap)/.test(m.src || '');

/** BMW's guidance as it says itself (guidanceState): false = not guiding, null = it does not say. */
function guiding(state) {
    const v = state ? state.guidanceState : undefined;
    if (v === undefined || v === null) return null;
    if (typeof v === 'string') return !/INACTIVE|IDLE|OFF|NONE|STOP|NOT_/i.test(v);
    return typeof v === 'boolean' ? v : v !== 0;
}

class Route {
    constructor() { this.shown = null; this.next = null; this.raw = null; this.why = null; this.t = 0; }

    /**
     * m: the manoeuvre now, its distance run down by the speed; raw: the distance as the source last gave it; age: ms
     * since the source last wrote (null: not known). -> the manoeuvre to draw, or null (why: the reason).
     */
    step(m, raw, age, kmh, now, state) {
        const dt = Math.max(0, Math.min(1, (now - this.t) / 1000)), go = (kmh > 0 ? kmh / 3.6 : 0) * dt;
        this.t = now;
        const no = (why) => { this.why = why; this.shown = this.next = null; return null; };
        if (!m) { this.raw = null; return no('none'); }
        if (!fromPhone(m) && guiding(state) === false) return no('BMW is not guiding');
        if (age !== null && age !== undefined && age > SILENT_MS && kmh > 10) return no('silent');
        const key = keyOf(m), whole = typeof m.dist === 'number' && isFinite(m.dist);
        // the metres stay while the car drives on
        if (!this.raw || this.raw.v !== raw || this.raw.key !== key) this.raw = { v: raw, key, run: 0 };
        this.raw.run += go;
        if (whole && this.raw.run > STUCK_M) return no('the distance stands still');
        if (this.shown && this.shown.key === key && whole) { this.shown.m = m; this.next = null; this.why = null; return m; }
        if (!this.next || this.next.key !== key) this.next = { key, at: now };
        if (whole && now - this.next.at >= SETTLE_MS) { this.shown = { key, m }; this.next = null; this.why = null; return m; }
        this.why = whole ? 'settling' : 'no distance yet';
        // the one before it, driven on, for the moment the new one takes; not for longer
        if (this.shown && now - this.next.at < 2500) {
            this.shown.m = Object.assign({}, this.shown.m, { dist: Math.max(0, this.shown.m.dist - go) });
            return this.shown.m;
        }
        this.shown = null;
        return null;
    }
}

module.exports = { Route, guiding, SETTLE_MS, SILENT_MS, STUCK_M };
