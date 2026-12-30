'use strict';
/**
 * passage.js - the car's way up to a junction and through it, evenly between the values that come once a second.
 *
 *   Glide      a distance that runs down with the speed and leans towards each new value instead of jumping to it
 *   Passage    where the car is in the turn: s metres past the junction (negative before it). The arrow is drawn from
 *              there (scene.js turns it back as the car turns), and is kept while the car is still in the turn: the
 *              navigation goes on to the next manoeuvre as the car enters the junction, and the arrow used to vanish
 *              (or point to the next one) half way round.
 *
 * s goes on past the junction only with a reason: the navigation has gone on to the next manoeuvre, or the GPS shows the car
 * turning. Without one it stops at the junction (the distance said 0 m too early). Plain Node 8.
 */
const RP = require('./roadpath');

const PASSES = { turn: 1, fork: 1, uturn: 1, roundabout: 1 };
const NEAR = 35;            // followed from here on
const HOLD_FROM = 25;       // the navigation goes on this close to the junction: the car is at it (further off: a new route)
const RING_R = 15;          // a roundabout's radius when the map does not say, metres
const TURN = { from: -5, to: 7, end: 16 };

/** A distance shown evenly: down by the speed, towards the target in about 0.7 s; a jump or another key: at once. */
class Glide {
    constructor() { this.key = null; this.v = null; this.t = 0; }
    step(key, target, kmh, now) {
        if (typeof target !== 'number' || !isFinite(target)) { this.key = null; this.v = null; return target; }
        const dt = Math.max(0, Math.min(1, (now - this.t) / 1000));
        this.t = now;
        if (this.key !== key || this.v === null || Math.abs(target - this.v) > Math.max(30, target * 0.2)) { this.key = key; this.v = target; return target; }
        const v = this.v - (kmh > 0 ? kmh / 3.6 : 0) * dt;
        this.v = Math.max(0, v + (target - v) * (1 - Math.exp(-dt / 0.7)));
        return this.v;
    }
}

const keyOf = (m) => [m.type, m.angle, m.exit, m.exitNumber, m.road].join('|');

/** The turn's stretch in metres from the junction: { from, to (the car is round), end (the arrow is gone) }. */
function stretch(m) {
    if (!m || m.type !== 'roundabout') return TURN;
    const r = m.geo && m.geo.ring && m.geo.ring.radius || RING_R;
    let travel = ((180 - (m.exit || 360)) % 360 + 360) % 360 || 360;
    const take = (m.ringExits || []).filter((e) => e.take)[0];
    if (take) travel = take.travel;
    const to = Math.max(8, r * travel * Math.PI / 180);
    return { from: -5, to, end: to + 9 };
}

class Passage {
    constructor() { this.cur = null; this.t = 0; }

    /**
     * m: the manoeuvre now (its distance even, made exact by the map) or null; kmh; now (ms); turned: how far the car has
     * turned from the way in, degrees right + (GPS), or null. -> { m, s, held } to draw: s undefined away from a junction;
     * held: m is the turn the car is still in, not the navigation's.
     */
    step(m, kmh, now, turned) {
        const dt = Math.max(0, Math.min(1, (now - this.t) / 1000)), go = (kmh > 0 ? kmh / 3.6 : 0) * dt;
        this.t = now;
        const c = this.cur, d = m && typeof m.dist === 'number' ? m.dist : null;
        if (c && !c.held) {
            if (m && d !== null && keyOf(m) === c.key && d <= c.d + 40) return this._follow(m, d, go, turned);
            // corrected on the way in (another kind or name, the same place): follow the new one
            if (m && d !== null && PASSES[m.type] && c.s < 0 && d < NEAR && Math.abs(d + c.s) < 15) { this.cur = null; return this._start(m, d); }
            if (c.s < -HOLD_FROM) this.cur = null;
            else { c.held = now; c.run = 0; }
        }
        if (this.cur) {
            const h = this.cur, st = stretch(h.m), part = this._part(h.m, turned);
            h.s += go;
            h.run += go;
            const ring = h.m.type === 'roundabout';
            if (!ring && part !== null) {
                if (part > 0.7) h.s = Math.max(h.s, st.to);
                else if (part < 0.25) h.s = Math.min(h.s, 5);
            }
            const missed = !ring && part !== null && part < 0.25 && h.run > HOLD_FROM + 20;
            const late = now - h.held > (kmh > 3 ? (ring ? 25000 : 12000) : 5000);
            const next = m && d !== null && d < 120 && h.s >= st.to;
            if (!(h.s >= st.end || missed || late || next)) return { m: h.m, s: h.s, held: true };
            this.cur = null;
        }
        return this._start(m, d);
    }

    /** The share of the turn the GPS shows done, or null. */
    _part(m, turned) {
        if (turned === null || turned === undefined || !m) return null;
        const full = m.type === 'uturn' ? 180 : typeof m.precise === 'number' ? m.precise : m.angle || 0;
        if (Math.abs(full) < 35) return null;
        const t = m.type === 'uturn' ? Math.abs(RP.wrap(turned)) : RP.wrap(turned);
        return t / full;
    }

    _start(m, d) {
        if (!m || d === null || d > NEAR || !PASSES[m.type]) return { m, s: undefined, held: false };
        this.cur = { key: keyOf(m), m, d, s: -d, held: 0, run: 0 };
        return { m, s: -d, held: false };
    }

    _follow(m, d, go, turned) {
        const c = this.cur, st = stretch(m), part = this._part(m, turned);
        c.m = m;
        c.d = d;
        if (d > NEAR + 10) { this.cur = null; return { m, s: undefined, held: false }; }
        if (d > 3) c.s = -d;
        else {
            // at the junction: on round a ring; into a turn only as far as the GPS shows it
            const max = m.type === 'roundabout' ? st.to * 0.9 : part !== null && part > 0.25 ? st.end : 0;
            c.s = Math.max(Math.min(c.s + go, max), Math.min(c.s, max), -d);
            if (part !== null && part > 0.7 && m.type !== 'roundabout') c.s = Math.max(c.s, st.to);
        }
        return c.s >= st.end ? { m: null, s: undefined, held: false } : { m, s: c.s, held: false };
    }
}

module.exports = { Glide, Passage, stretch, keyOf, PASSES };
