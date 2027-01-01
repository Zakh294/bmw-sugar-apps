'use strict';
/**
 * alerts.js - decides when a camera is coming up.
 *
 *   const eng = new AlertEngine(cameras, settings);
 *   eng.update({ lat, lon, t }, speedKmh)  -> every GPS fix: the alert to show, or null:
 *       { id, cam, dist (m, rounded), limit, speed, over: 0 | 1 | 2, label, again }
 *       over 0: within the limit, 1: over it, 2: over by more than the fine threshold (20 km/h in Ukraine)
 *       again: another camera right after the one just passed, or the same one back after a moment: no new sound
 *   eng.coast(t, speedKmh)                 -> between the fixes and without GPS: the same alert, counted down by the speed
 *
 * Heading comes from the track: the bearing between fixes at least HEAD_MIN_M apart. The warning starts at
 * lead seconds x speed (at least minWarn, at most maxWarn metres) and stays until the camera is passed.
 *
 * A camera with its roads (cam.ways: the lines that lead to it, tools/speedcam_ua/build_approaches.js; Ukraine) warns
 * when the car is on one of them going its way, with the metres along the road: not for a camera on the next street or
 * the one being crossed, and also round a bend. The warning goes when the car turns off. Where the map may be wrong
 * (a new road), a camera straight ahead on a road going the same way still warns from NET_M.
 *
 * A camera without them (other countries, "roadMatch" off): "ahead" is when the bearing to it is within AHEAD_DEG of the
 * heading (wider when close, for bends), the distance is a straight line, and it is passed when that grows again after
 * it was under PASS_M, or the camera falls behind.
 *
 * A passed camera stays quiet for COOL_MS (on its roads: unless the car comes back the other way), and so do the ones
 * at the same place. The official list has no travel direction per camera, so one for the other carriageway warns too.
 *
 * Plain Node 8.
 */
const geo = require('./geo');

const HEAD_MIN_M = 12;          // a heading from fixes this far apart (GPS noise at a crawl)
const AHEAD_DEG = 30;           // within this of the heading: ahead
const AHEAD_NEAR_DEG = 60;      // ... closer than NEAR_M
const NEAR_M = 200;
const PASS_M = 90;              // closer than this, then further again: passed
const COOL_MS = 120000;         // a passed camera is quiet this long
const PAIR_M = 200;             // ... and so are the cameras this close to it (the other carriageway's, 70 such pairs)
const SAME_M = 60;              // with roads: only the ones this close; a further one warns (again: without a new sound)
const AGAIN_MS = 15000;
const MIN_KMH = 8;              // no new alerts slower than this
const FINE_OVER = 20;           // red past the limit + 20 km/h (Ukraine fines from there)
const ZONE_M = 2000;            // a danger zone (France) starts this far before the camera ...
const ZONE_FAST_M = 4000;       // ... at motorway speed (110 km/h and over)
// the camera's roads
const ON_M = 28, ON_DEG = 45;   // on a road: this near its line, going its way
const KEEP_M = 45, KEEP_DEG = 65; // ... once warned
const SURE = 2;                 // fixes in a row on it before the warning (one when the camera is under URGENT_S away)
const URGENT_S = 8;
const OFF_FIXES = 3;            // off every line for so many fixes: turned off, the warning goes
const AT_M = 12;                // this near along the road: passed
const NET_M = 250, NET_SIDE_M = 30, NET_DEG = 25; // not on a line, but heading past the camera along its road
const AWAY_M = 250;             // a passed camera may warn again once the car was this far from it (a loop back)
const COAST_MS = 60000;         // without GPS the warning is counted down for so long at most

class Track {
    constructor() { this.anchor = null; this.heading = null; this.headingT = 0; this.v = 0; }
    feed(fix) {
        if (!this.anchor) { this.anchor = fix; return this.heading; }
        const d = geo.distance(this.anchor.lat, this.anchor.lon, fix.lat, fix.lon);
        if (d >= HEAD_MIN_M) {
            this.heading = geo.bearing(this.anchor.lat, this.anchor.lon, fix.lat, fix.lon);
            this.headingT = fix.t;
            this.v = fix.t > this.anchor.t ? d / (fix.t - this.anchor.t) * 3600 : 0;
            this.anchor = fix;
        }
        // a heading older than 20 s (stopped for long): unknown until the car moves again
        if (this.heading !== null && fix.t - this.headingT > 20000) this.heading = null;
        return this.heading;
    }
    /** The speed by the fixes (km/h), for a car that sends none; 0 when it has not moved for 4 s. */
    kmh(t) { return t - this.headingT < 4000 && this.v < 260 ? this.v : 0; }
}

/**
 * A camera's roads in metres round it, made when the car is first near: { lines: [{ xy: [[x, y], ...] against the
 * traffic, s: [metres of road to the camera at each] }], b: [the traffic's bearings at the camera] }; null: none.
 */
function roadsOf(cam) {
    if (cam.road !== undefined) return cam.road;
    cam.road = null;
    if (!Array.isArray(cam.ways) || !cam.ways.length) return null;
    const ky = geo.distance(cam.lat, cam.lon, cam.lat + 0.01, cam.lon) / 1000, kx = geo.distance(cam.lat, cam.lon, cam.lat, cam.lon + 0.01) / 1000;
    const la0 = cam.lat * 1e5, lo0 = cam.lon * 1e5, lines = [], b = [];
    cam.ways.forEach((w) => {
        if (!Array.isArray(w) || w.length < 5) return;
        let la = w[1], lo = w[2], d = w[0];
        const xy = [[(lo - lo0) * kx, (la - la0) * ky]], s = [d];
        for (let i = 3; i + 1 < w.length; i += 2) {
            la += w[i]; lo += w[i + 1];
            const p = [(lo - lo0) * kx, (la - la0) * ky], q = xy[xy.length - 1];
            d += Math.sqrt((p[0] - q[0]) * (p[0] - q[0]) + (p[1] - q[1]) * (p[1] - q[1]));
            xy.push(p); s.push(d);
        }
        if (w[0] === 0) b.push(toward(xy[1], xy[0]));
        lines.push({ xy, s });
    });
    cam.road = lines.length ? { lines, b, kx, ky } : null;
    return cam.road;
}
function toward(a, b) { return (Math.atan2(b[0] - a[0], b[1] - a[1]) / geo.RAD + 360) % 360; }

/**
 * The car on a camera's roads: { s: metres of road to the camera, d: metres beside the line }, or null. heading null: any.
 * A road may lead past the camera and round to it again (a loop, an interchange), and is then there twice: the one
 * nearer to the camera counts, or nearest to `est`, the metres expected.
 */
function onRoad(cam, fix, heading, maxM, maxDeg, est) {
    const R = roadsOf(cam);
    if (!R) return null;
    const x = (fix.lon - cam.lon) * 1e5 * R.kx, y = (fix.lat - cam.lat) * 1e5 * R.ky;
    let best = null;
    R.lines.forEach((l) => {
        for (let i = 0; i + 1 < l.xy.length; i++) {
            const a = l.xy[i], b = l.xy[i + 1], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
            if (!l2) continue;
            const t = ((x - a[0]) * vx + (y - a[1]) * vy) / l2;
            // before the line's first point at the camera: past it
            if (t < 0 && i === 0 && l.s[0] === 0) continue;
            const k = Math.max(0, Math.min(1, t)), dx = x - a[0] - vx * k, dy = y - a[1] - vy * k, d = Math.sqrt(dx * dx + dy * dy);
            if (d > maxM) continue;
            const turn = heading === null ? 0 : Math.abs(geo.angleDiff(heading, toward(b, a)));
            if (turn > maxDeg) continue;
            const s = l.s[i] + Math.sqrt(l2) * k, cost = d + turn * 0.3 + (est === undefined ? s * 0.02 : Math.abs(s - est) * 0.05);
            if (!best || cost < best.cost) best = { s, d, cost };
        }
    });
    return best;
}

class AlertEngine {
    /**
     * cameras: [{ id, lat, lon, limit (km/h or null), label, legal ('ok' | 'zones'), units, ways }]; opts(): { lead (s), minWarn (m),
     * maxWarn (m), tolerance (km/h), roadMatch (false: never by the camera's roads) }
     * (read on every update, so a settings change works at once).
     */
    constructor(cameras, opts) {
        this.setCameras(cameras);
        this.opts = typeof opts === 'function' ? opts : () => (opts || {});
        this.track = new Track();
        this.active = null;        // { cam, minD, lastD, growing; by its roads: road, off; est: the metres shown, t: when }
        this.cool = new Map();     // id -> { cam, t: until quiet, road: passed by its roads, b: the heading it was passed with, or null }
        this.sure = new Map();     // id -> { n: fixes in a row on its road, t }
        this.passedT = -Infinity;
        this.dropped = null;       // { id, t }: the last camera whose road the car left
        this.lastFix = null;
    }

    /** A new camera list (the packs in use changed): the camera being warned about stays until it is passed. */
    setCameras(cameras) {
        this.index = new geo.GridIndex(cameras);
        this.count = cameras.length;
        this.hasZones = cameras.some((c) => c.legal === 'zones');
    }

    /**
     * Where a camera's warning starts. A "zones" country (France) may only be told of a danger zone, never of the
     * camera's place: the zone starts 2 km before it, 4 km at motorway speed, so it does not give the place away.
     */
    warnFor(cam, speedKmh) {
        const d = this.warnDistance(speedKmh);
        return cam && cam.legal === 'zones' ? Math.max(d, speedKmh >= 110 ? ZONE_FAST_M : ZONE_M) : d;
    }

    warnDistance(speedKmh) {
        const o = this.opts();
        const lead = o.lead || 20, lo = o.minWarn || 300, hi = o.maxWarn || 1000;
        return Math.max(lo, Math.min(hi, (speedKmh / 3.6) * lead));
    }

    _over(speed, limit) {
        const tol = this.opts().tolerance || 0;
        if (!(limit > 0) || !(speed >= 0)) return 0;
        if (speed > limit + FINE_OVER) return 2;
        return speed > limit + tol ? 1 : 0;
    }

    _alert(a, speed) {
        const d = Math.round(a.est / 10) * 10;
        return { id: a.cam.id, cam: a.cam, dist: d, limit: a.cam.limit, speed: Math.round(speed), over: this._over(speed, a.cam.limit), label: a.cam.label,
            zone: a.cam.legal === 'zones', units: a.cam.units || 'kmh', again: !!a.again };
    }

    _byRoad(cam) { return this.opts().roadMatch !== false && !!roadsOf(cam); }

    /** The metres shown: a new measure, never a few metres back up from what was counted down. */
    _measure(a, d, t) {
        a.est = a.est !== undefined && d > a.est && d < a.est + 25 ? a.est : d;
        a.t = t;
    }

    /** Counts the active warning down to time t. */
    _run(a, t, speed) {
        if (t > a.t) { a.est = Math.max(0, a.est - (speed / 3.6) * (t - a.t) / 1000); a.t = t; }
    }

    /** Between the fixes, and while there is no GPS (a tunnel, tall houses): the warning goes on by the car's speed. */
    coast(t, speedKmh) {
        const a = this.active, speed = speedKmh >= 0 ? speedKmh : 0;
        if (!a) return null;
        this._run(a, t, speed);
        const gap = this.lastFix ? t - this.lastFix.t : Infinity;
        if (gap > 3000 && (a.est <= AT_M || gap > COAST_MS)) { this._passed(a, t); return null; }
        return this._alert(a, speed);
    }

    _passed(a, t) {
        const c = a.cam, quiet = (x) => this.cool.set(x.id, { cam: x, t: t + COOL_MS, road: !!a.road, b: a.road ? this.track.heading : null });
        quiet(c);
        this.index.near(c.lat, c.lon, PAIR_M).forEach((n) => { if (!a.road || n.d <= SAME_M || !this._byRoad(n.item)) quiet(n.item); });
        this.passedT = t;
        this.active = null;
    }

    /** Is the camera being warned about still coming? By its roads. -> its alert, or null (passed, or turned off) */
    _follow(a, fix, speed, heading) {
        this._run(a, fix.t, speed);
        const on = onRoad(a.cam, fix, heading, KEEP_M, KEEP_DEG, a.est);
        if (on) {
            a.off = 0;
            this._measure(a, on.s, fix.t);
            if (on.s > AT_M) {
                if (on.s > this.warnFor(a.cam, speed) + 600) { this.active = null; return null; }
                return this._alert(a, speed);
            }
            this._passed(a, fix.t);
            return null;
        }
        // not on its roads: past it, going straight at it where the map has no road (the net), or turned off
        if (a.est <= AT_M + 20) { this._passed(a, fix.t); return null; }
        const net = this._net(a.cam, fix, heading);
        if (net !== null) { a.off = 0; this._measure(a, net, fix.t); return this._alert(a, speed); }
        if (++a.off < OFF_FIXES) return this._alert(a, speed);
        this.dropped = { id: a.cam.id, t: fix.t };
        this.active = null;
        return null;
    }

    /** Heading past the camera along its road, near it, though on none of its lines: the metres to it, or null. */
    _net(cam, fix, heading) {
        const R = roadsOf(cam);
        if (!R || heading === null || !R.b.some((b) => Math.abs(geo.angleDiff(heading, b)) < NET_DEG)) return null;
        const d = geo.distance(fix.lat, fix.lon, cam.lat, cam.lon), q = geo.angleDiff(heading, geo.bearing(fix.lat, fix.lon, cam.lat, cam.lon)) * geo.RAD;
        return d <= NET_M && Math.cos(q) > 0 && Math.abs(Math.sin(q)) * d < NET_SIDE_M ? d : null;
    }

    _cooled(id, heading) {
        const c = this.cool.get(id);
        // back along the same road the other way: it may fine that way too
        return !!c && !(c.b !== null && heading !== null && Math.abs(geo.angleDiff(c.b, heading)) > 120);
    }

    update(fix, speedKmh) {
        if (!fix) { return this.active ? this._alert(this.active, speedKmh || 0) : null; }
        this.lastFix = fix;
        const speed = speedKmh >= 0 ? speedKmh : 0;
        const heading = this.track.feed(fix);
        this.cool.forEach((c, k) => {
            if (c.t <= fix.t || (c.road && geo.distance(fix.lat, fix.lon, c.cam.lat, c.cam.lon) > AWAY_M)) this.cool.delete(k);
        });

        // the camera being warned about: still coming, or passed?
        if (this.active && this.active.road) {
            const r = this._follow(this.active, fix, speed, heading);
            if (r) return r;
        } else if (this.active) {
            const a = this.active, c = a.cam;
            const d = geo.distance(fix.lat, fix.lon, c.lat, c.lon);
            const behind = heading !== null && d > 30 && Math.abs(geo.angleDiff(heading, geo.bearing(fix.lat, fix.lon, c.lat, c.lon))) > 100;
            a.growing = d > a.lastD + 3 ? a.growing + 1 : d < a.lastD - 3 ? 0 : a.growing;
            a.minD = Math.min(a.minD, d);
            a.lastD = d;
            this._measure(a, d, fix.t);
            const passed = behind || (a.minD < PASS_M && a.growing >= 2) || d > this.warnFor(c, speed) + 400;
            if (!passed) return this._alert(a, speed);
            this._passed(a, fix.t);
        }

        if (heading === null || speed < MIN_KMH) return null;
        const reach = this.hasZones ? this.warnFor({ legal: 'zones' }, speed) : this.warnDistance(speed);
        const near = this.index.near(fix.lat, fix.lon, reach);
        let best = null;
        for (const n of near) {
            const c = n.item;
            if (best && n.d >= best.est) break;         // the road is never shorter than the straight line
            if (n.d > this.warnFor(c, speed) || this._cooled(c.id, heading)) continue;
            if (this._byRoad(c)) {
                const on = onRoad(c, fix, heading, ON_M, ON_DEG), s = on ? on.s : this._net(c, fix, heading);
                if (s === null || s > this.warnFor(c, speed) || s <= AT_M) continue;
                const was = this.sure.get(c.id), k = was && fix.t - was.t < 3500 ? was.n + 1 : 1;
                this.sure.set(c.id, { n: k, t: fix.t });
                if (k < SURE && s > (speed / 3.6) * URGENT_S) continue;
                if (!best || s < best.est) best = { cam: c, road: true, off: 0, est: s, t: fix.t };
                continue;
            }
            const diff = Math.abs(geo.angleDiff(heading, geo.bearing(fix.lat, fix.lon, c.lat, c.lon)));
            if (diff > (n.d < NEAR_M ? AHEAD_NEAR_DEG : AHEAD_DEG)) continue;
            best = { cam: c, minD: n.d, lastD: n.d, growing: 0, est: n.d, t: fix.t };
        }
        if (this.sure.size > 50) this.sure.forEach((v, k) => { if (fix.t - v.t > 3500) this.sure.delete(k); });
        if (!best) return null;
        best.again = !!best.road && (fix.t - this.passedT < AGAIN_MS || (!!this.dropped && this.dropped.id === best.cam.id && fix.t - this.dropped.t < AGAIN_MS));
        this.active = best;
        return this._alert(best, speed);
    }

    /** The metres of road to a camera when the car is on a road that leads to it, else null (the page). */
    roadTo(cam, fix) {
        const on = fix && this._byRoad(cam) ? onRoad(cam, fix, this.track.heading, ON_M, ON_DEG) : null;
        return on ? on.s : null;
    }

    /** Nearest camera at any distance (the page): { cam, d } or null. */
    nearest(fix) {
        if (!fix) return null;
        const n = this.index.nearest(fix.lat, fix.lon);
        return n ? { cam: n.item, d: n.d } : null;
    }
}

module.exports = { AlertEngine, Track, FINE_OVER, roadsOf, onRoad };
