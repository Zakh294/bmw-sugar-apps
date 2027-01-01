'use strict';
/**
 * node tools/speedcam_ua/drive_check.js <tiles dir> [routes per camera] [alerts.js ...] - how well the warnings do on
 * made-up drives: random routes on the real roads (the tiles of the release "roads") round every Ukrainian camera, a GPS
 * fix a second, off by a few metres. For each alerts.js given (default: the app's) it prints
 *   missed    the car passed a camera and was not warned at least 4 s before it
 *   lead      seconds from the warning to the camera
 *   false     warnings for a camera the car did not pass: on a road it was never on ("other road"), or it turned off
 *             before the camera ("turned off": nobody can know that)
 *   distance  how far the shown distance is from the real one along the road
 * Nothing here runs in the car.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const roads = require(path.join(ROOT, 'apps', 'hud_turn', 'roads'));
const geo = require(path.join(ROOT, 'apps', 'speedcam_ua', 'geo'));
const { passes, local } = require('./build_approaches');
const APP = path.join(ROOT, 'apps', 'speedcam_ua');

const dir = process.argv[2], PER = Number(process.argv[3]) || 6, WHICH = process.argv.slice(4).filter((a) => !/^--/.test(a));
const BAD_GPS = process.argv.indexOf('--bad-gps') > 0;
let seed = 11;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
const V = [0, 33, 25, 16, 14, 14, 13, 9, 6, 6];

/** A drive from a random street near the camera: [[x, y, speed m/s], ...] a point a metre or so, 3.5 km at most. */
function route(L) {
    // every other drive on the bigger roads, where most of the driving is
    const top = rnd() < 0.5 ? 4 : 7;
    const near = L.ways.filter((w) => w.cls <= top && w.xy.length > 1 && w.xy.some((p) => Math.hypot(p[0], p[1]) < 1300));
    if (!near.length) return null;
    let w = near[Math.floor(rnd() * near.length)];
    const i0 = Math.floor(rnd() * (w.xy.length - 1));
    let d = w.flags & 1 ? 1 : w.flags & 2 ? -1 : rnd() < 0.5 ? 1 : -1, i = d > 0 ? i0 + 1 : i0, p = w.xy[d > 0 ? i0 : i0 + 1];
    const out = [{ p, v: V[w.cls], w }];
    let len = 0, b = null;
    while (len < 3500) {
        const q = w.xy[i], st = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (Math.hypot(q[0], q[1]) > 1420) break;
        if (st > 0.3) b = (Math.atan2(q[0] - p[0], q[1] - p[1]) * 180 / Math.PI + 360) % 360;
        len += st;
        p = q;
        out.push({ p: q, v: V[w.cls], w });
        const outs = [];
        (L.at[Math.round(w.pts[i][0] * 1e6) + ',' + Math.round(w.pts[i][1] * 1e6)] || []).forEach((h) => [1, -1].forEach((e) => {
            if ((e === 1 && h.w.flags & 2) || (e === -1 && h.w.flags & 1)) return;
            const j = h.i + e;
            if (j < 0 || j >= h.w.xy.length) return;
            const r = h.w.xy[j], turn = Math.abs(roads.wrap(Math.atan2(r[0] - q[0], r[1] - q[1]) * 180 / Math.PI - (b || 0)));
            if (turn < 150) outs.push({ w: h.w, i: j, d: e, turn });
        }));
        if (!outs.length) break;
        outs.sort((x, y) => x.turn - y.turn);
        const go = rnd() < 0.85 ? outs[0] : outs[Math.floor(rnd() * outs.length)];
        w = go.w; i = go.i; d = go.d;
    }
    return len > 400 ? { pts: out, len } : null;
}

/** The drive as fixes a second: { x, y (the truth), s (metres driven), lat, lon (what GPS says), v }. */
function drive(L, r) {
    const out = [], bias = [gauss() * (BAD_GPS ? 8 : 3), gauss() * (BAD_GPS ? 8 : 3)], f = 0.8 + rnd() * 0.4, n = BAD_GPS ? 5 : 2;
    let i = 0, along = 0, s = 0;
    for (;;) {
        out.push((() => {
            const a = r.pts[i], b = r.pts[i + 1], l = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]) || 1, x = a.p[0] + (b.p[0] - a.p[0]) * along / l, y = a.p[1] + (b.p[1] - a.p[1]) * along / l;
            const g = L.F.ll(x + bias[0] + gauss() * n, y + bias[1] + gauss() * n);
            return { x, y, s, lat: g[0], lon: g[1], v: b.v * f };
        })());
        let left = out[out.length - 1].v;
        s += left;
        while (left > 0) {
            const a = r.pts[i], b = r.pts[i + 1], l = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
            if (along + left < l) { along += left; left = 0; } else { left -= l - along; along = 0; i++; if (i + 1 >= r.pts.length) return out; }
        }
    }
}

const { Packs } = require(path.join(APP, 'packs'));
const cams = new Packs({ dir: path.join(APP, 'packs') }).cameras(['ua']).sort((a, b) => Math.floor(a.lat) - Math.floor(b.lat) || a.lon - b.lon);
const map = new roads.RoadMap(dir), index = new geo.GridIndex(cams);
const engines = (WHICH.length ? WHICH : [path.join(APP, 'alerts.js')]).map((f) => ({ f, E: require(path.resolve(f)).AlertEngine, pass: 0, late: 0, missed: 0, lead: [], other: 0, off: 0, good: 0, err: [], sec: 0, falseSec: 0, missedAt: {}, otherAt: {} }));
let km = 0, ms = {};
cams.forEach((cam) => {
    const L = local(map, cam.lat, cam.lon);
    // every camera round here and where its road passes it
    const here = index.near(cam.lat, cam.lon, 1400).map((n) => {
        const o = L.F.xy(n.item.lat, n.item.lon), LL = n.item === cam ? L : local(map, n.item.lat, n.item.lon);
        return { c: n.item, p: passes(LL, n.item.label).map((q) => ({ p: [q.p[0] + o[0], q.p[1] + o[1]], b: q.b, w: q.w.id })) };
    });
    for (let k = 0; k < PER; k++) {
        const r = route(L);
        if (!r) continue;
        const fixes = drive(L, r);
        km += r.len / 1000;
        // where the route really passes a camera: on its road, at it
        const real = [];
        here.forEach((h) => h.p.forEach((q) => {
            let s = 0;
            for (let i = 0; i + 1 < r.pts.length; i++) {
                const a = r.pts[i].p, b = r.pts[i + 1].p, vx = b[0] - a[0], vy = b[1] - a[1], l = Math.hypot(vx, vy);
                if (l > 0.3) {
                    const t = ((q.p[0] - a[0]) * vx + (q.p[1] - a[1]) * vy) / (l * l);
                    if (t >= 0 && t < 1 && Math.hypot(a[0] + vx * t - q.p[0], a[1] + vy * t - q.p[1]) < 2 && Math.abs(roads.wrap(Math.atan2(vx, vy) * 180 / Math.PI - q.b)) < 45) real.push({ c: h.c, s: s + t * l, b: q.b });
                }
                s += l;
            }
        }));
        engines.forEach((E) => {
            const eng = new E.E(cams, () => ({ lead: 20, minWarn: 300, maxWarn: 1200, tolerance: 0 }));
            eng.index = index;
            const eps = [];
            let cur = null;
            const t0 = process.hrtime();
            fixes.forEach((f, i) => {
                const a = eng.update({ lat: f.lat, lon: f.lon, t: 1e6 + i * 1000 }, f.v * 3.6);
                if (!a) { cur = null; return; }
                if (!cur || cur.id !== a.id) { cur = { id: a.id, cam: a.cam, i0: i, i1: i, d: [] }; eps.push(cur); }
                cur.i1 = i;
                cur.d.push([f.s, a.dist]);
            });
            const t1 = process.hrtime(t0);
            ms[E.f] = (ms[E.f] || 0) + t1[0] * 1000 + t1[1] / 1e6;
            E.sec += fixes.length;
            real.forEach((p) => {
                // enough road before it to warn at all
                if (p.s < 120 || p.s > fixes[fixes.length - 1].s - 5) return;
                const e = eps.filter((x) => geo.distance(x.cam.lat, x.cam.lon, p.c.lat, p.c.lon) < 60 && fixes[x.i0].s < p.s && fixes[x.i1].s > p.s - 120).pop();
                // it came onto the camera's road in the last metres: no one can warn of it 4 s before
                const at = fixes.findIndex((f) => f.s >= p.s), b4 = fixes[at - 4], b5 = fixes[at - 5];
                if (!b5 || Math.abs(roads.wrap(Math.atan2(b4.x - b5.x, b4.y - b5.y) * 180 / Math.PI - p.b)) > 50) { E.late++; return; }
                E.pass++;
                // a warning that went on from one camera to the next beside it counts from its start
                let i0 = e ? e.i0 : 0;
                eps.slice().reverse().forEach((x) => { if (e && x.i1 === i0 - 1 && geo.distance(x.cam.lat, x.cam.lon, p.c.lat, p.c.lon) < 200) i0 = x.i0; });
                const lead = e ? at - i0 : 0;
                if (lead < 4) { E.missed++; E.missedAt[p.c.id] = (E.missedAt[p.c.id] || 0) + 1; } else E.lead.push(lead);
                if (e) e.d.forEach((x) => { if (x[0] < p.s) E.err.push(Math.abs(p.s - x[0] - x[1])); });
            });
            eps.forEach((e) => {
                const hit = real.some((p) => geo.distance(e.cam.lat, e.cam.lon, p.c.lat, p.c.lon) < 60 && p.s > fixes[e.i0].s - 40);
                if (hit) { E.good++; return; }
                if (fixes.length - e.i0 < 20 && e.i1 === fixes.length - 1) return;      // the drive ended before one could tell
                // was the car ever on the camera's road, going its way?
                const h = here.filter((x) => x.c.id === e.id)[0];
                const names = h ? h.p.map((q) => q.w) : [];
                const on = names.length && r.pts.some((q) => names.indexOf(q.w.id) >= 0 || (q.w.name && h && L.ways.some((w) => names.indexOf(w.id) >= 0 && w.name === q.w.name)));
                E[on ? 'off' : 'other']++;
                if (!on) E.otherAt[e.id] = (E.otherAt[e.id] || 0) + 1;
                E.falseSec += e.i1 - e.i0 + 1;
            });
        });
    }
});
const q = (a, f) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) * f)] : null; };
console.log('roads round ' + cams.length + ' cameras, ' + Math.round(km) + ' km driven' + (BAD_GPS ? ', bad GPS' : ''));
engines.forEach((E) => {
    const pc = (a, b) => (b ? (100 * a / b).toFixed(1) + ' %' : '-');
    console.log('\n' + E.f);
    console.log('  passes ' + E.pass + ' (and ' + E.late + ' where it turned in right at the camera), missed ' + E.missed + ' (' + pc(E.missed, E.pass) + '), lead s: p10 ' + q(E.lead, 0.1) + ', median ' + q(E.lead, 0.5));
    console.log('  warnings ' + (E.good + E.off + E.other) + ': right ' + E.good + ', other road ' + E.other + ' (' + pc(E.other, E.good + E.off + E.other) + '), turned off ' + E.off + '; false seconds ' + E.falseSec);
    console.log('  distance off by: median ' + Math.round(q(E.err, 0.5)) + ' m, p90 ' + Math.round(q(E.err, 0.9)) + ' m, p99 ' + Math.round(q(E.err, 0.99)) + ' m; ' + (1000 * ms[E.f] / E.sec).toFixed(0) + ' us a fix');
    if (process.argv.indexOf('--where') > 0) console.log('  missed', JSON.stringify(E.missedAt), '\n  other', JSON.stringify(E.otherAt));
});
