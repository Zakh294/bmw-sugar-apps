'use strict';
/**
 * node tools/hud_turn/drive_sim.js [routes] [seed] [lat] [lon] [hard] - made-up drives on the real built-in road map: a random
 * route near a point (Lviv by default), a GPS fix a second with noise, the navigation's metres to the turn and the
 * street's name as Android Auto gives them. hard: a worse day: no street's
 * name, GPS off by some 10 m, the metres off by up to 30. Counts how often osm.js picks the junction the route really turns at,
 * how often its choice changes on the way in, and the shown angle's error. Nothing here runs in the car.
 */
const path = require('path');
const APP = path.join(__dirname, '..', '..', 'apps', 'hud_turn');
const roads = require(path.join(APP, 'roads'));
const { Precise } = require(path.join(APP, 'osm'));

let seed = Number(process.argv[3]) || 7;
// mulberry32: whole 32-bit numbers (the earlier generator lost bits in doubles and soon repeated the same few drives)
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
const LAT = Number(process.argv[4]) || 49.835, LON = Number(process.argv[5]) || 24.02, WANT = Number(process.argv[2]) || 200;
const HARD = process.argv[6] === 'hard', GE = HARD ? 5 : 2;
const map = new roads.RoadMap('/nonexistent', null, path.join(APP, 'roads_builtin.pack'));
const kindOf = (a) => { const s = a < 0 ? -1 : 1, x = Math.abs(a); return x < 60 ? 40 * s : x > 115 ? 135 * s : 90 * s; };

/** A stretch of road of at least 250 m to a node, and the branch taken there; null: this start gives none. */
function route() {
    const lat = LAT + (rnd() - 0.5) * 0.07, lon = LON + (rnd() - 0.5) * 0.1;
    const near = map.near(lat, lon, 150).filter((w) => w.cls <= 8 && !(w.flags & roads.ROUND));
    if (!near.length) return null;
    const w = near[Math.floor(rnd() * near.length)], i = Math.floor(rnd() * (w.pts.length - 1));
    const dir = w.flags & 1 ? 1 : w.flags & 2 ? -1 : rnd() < 0.5 ? 1 : -1;
    const F = roads.frame(w.pts[i][0], w.pts[i][1]), q = F.xy(w.pts[i + 1][0], w.pts[i + 1][1]);
    const b = (Math.atan2(q[0], q[1]) * 180 / Math.PI + 360) % 360;
    const match = { way: w, i, t: 0.5, dir, bearing: dir > 0 ? b : (b + 180) % 360 };
    const ways = map.near(lat, lon, 1100), walk = map._walk(match, 700, ways, 60);
    const js = walk.nodes.filter((n) => n.along > 250 && n.outs.length >= 2 && !n.inRound && !n.outs.some((x) => x.way.flags & roads.ROUND));
    if (!js.length) return null;
    const j = js[Math.floor(rnd() * js.length)], JF = roads.frame(j.lat, j.lon);
    const bs = map._branches(j.lat, j.lon, ways, JF).map((x) => { const p = roads.pointAt(x.xy, 20); return { angle: roads.wrap(Math.atan2(p[0], p[1]) * 180 / Math.PI - j.inBearing), name: x.way.name }; })
        .filter((x) => Math.abs(x.angle) > 25 && Math.abs(x.angle) < 160);
    if (!bs.length) return null;
    const b2 = bs[Math.floor(rnd() * bs.length)];
    return { walk, j, turn: b2 };
}
function at(walk, d) {
    const p = roads.pointAt(walk.pts, d);
    return walk.F.ll(p[0], p[1]);
}

const seen = new Set();
let wrong = 0, wrongLast = 0, n = 0, right = 0, steps = 0, none = 0, flips = 0, drops = 0, angErr = 0, angN = 0, lastRight = 0, guard = 0, ms = 0;
const now = Date.now;
let clock = 1e9;
Date.now = () => clock;
while (n < WANT && guard++ < WANT * 60) {
    const r = route();
    if (!r) continue;
    n++;
    seen.add(r.j.lat.toFixed(6) + r.j.lon.toFixed(6));
    const p = new Precise(map), jk = r.j.lat.toFixed(6) + ',' + r.j.lon.toFixed(6), v = 8 + rnd() * 10;
    const off = gauss() * (HARD ? 18 : 6);       // Google's junction point is not OSM's
    let prev = null, had = false, last = false, lastBad = false, ex = 0, ey = 0;
    for (let d = Math.max(0, r.j.along - 600); d < r.j.along - 8; d += v) {
        clock += 1000;
        ex = ex * 0.8 + gauss() * GE; ey = ey * 0.8 + gauss() * GE;
        const ll = at(r.walk, d), F = roads.frame(ll[0], ll[1]), g = F.ll(ex, ey);
        p.update({ lat: g[0], lon: g[1], t: clock });
        const dist = Math.max(3, r.j.along - d + off + gauss() * 4 + v * 0.5);
        const t0 = process.hrtime();
        const m = p.resolve({ type: 'turn', angle: kindOf(r.turn.angle), dist, road: HARD ? '' : r.turn.name });
        const dt = process.hrtime(t0); ms += dt[0] * 1e3 + dt[1] / 1e6;
        if (p.heading === null) continue;
        steps++;
        const got = m.path ? p.stat.junction : null;
        if (!got) { none++; if (had) drops++; }
        if (got === jk) right++;
        if (got && prev && got !== prev) flips++;
        if (got) { prev = got; had = true; }
        if (got && got !== jk) wrong++;
        last = got === jk;
        lastBad = !!got && got !== jk;
        if (typeof m.precise === 'number') { angErr += Math.abs(roads.wrap(m.precise - r.turn.angle)); angN++; }
    }
    if (last) lastRight++;
    if (lastBad) wrongLast++;
}
Date.now = now;
const pc = (a, b) => (100 * a / b).toFixed(1) + ' %';
console.log(n + ' routes (' + seen.size + ' junctions), wrong junction drawn ' + pc(wrong, steps) + ', at the turn ' + pc(wrongLast, n) + '; ' + steps + ' fixes: right junction ' + pc(right, steps) + ', at the turn ' + pc(lastRight, n) + '; none ' + pc(none, steps) + ', drop-outs ' + (drops / n).toFixed(2)
    + ' a route, changes ' + (flips / n).toFixed(2) + ' a route; angle error ' + (angErr / Math.max(1, angN)).toFixed(1) + '° on ' + pc(angN, steps) + '; ' + (ms / steps).toFixed(1) + ' ms');
