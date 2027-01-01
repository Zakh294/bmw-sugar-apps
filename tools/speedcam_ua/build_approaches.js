'use strict';
/**
 * node tools/speedcam_ua/build_approaches.js <tiles dir> [--fetch] - the roads that lead to each Ukrainian camera,
 * from the OpenStreetMap road tiles of the release "roads" (tools/hud_turn/build_roads.py), worked out here so the
 * car needs no map: data/speedcam_ua/approaches.json, which build_packs.py puts into the camera pack.
 * --fetch downloads the tiles the cameras need into <tiles dir> first.
 *
 * For a camera: the road it stands on (the nearest one, sooner a bigger road or the one its address names; at a crossing
 * both streets the address names, as it does not say which the camera watches), the carriageway of each driving direction there, and from there back against the traffic for REACH_M: along the road, and
 * at every junction also the ways that come in nearly straight (a fork, a slip road). Streets one has to turn from
 * are left out: after the turn the car is on the camera's road and is warned then.
 *
 * A camera's approaches: [[s, lat, lon, dlat, dlon, dlat, dlon, ...], ...]: lines against the traffic, in 1e-5 degrees,
 * the first point s metres of road before the camera (0: the camera; more: a fork, where another line goes on).
 * (c) OpenStreetMap contributors, ODbL 1.0: approaches.json is a derived database under the same licence.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const roads = require(path.join(ROOT, 'apps', 'hud_turn', 'roads'));
const RELEASE = 'https://github.com/Zakh294/bmw-sugar-apps/releases/download/roads/';

const REACH_M = 1350;           // the farthest warning (1200 m) and some
const SNAP_M = 60;              // a camera farther than this from every road: none (the app warns the old way)
const CROSS_M = 40;             // the other street of a crossing's address, this near
const UNSURE_M = 150;           // an announced camera in a town whose computed place may be farther off: none
const STRAIGHT_DEG = 35;        // a way coming in within this of the road ahead leads to the camera too
const SAME_NAME_DEG = 100;      // the same street round a corner
const MAX_LINES = 14;
const SIMPLIFY_M = 3;

const bearing = (a, b) => (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI + 360) % 360;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const diff = (a, b) => Math.abs(roads.wrap(a - b));
const key = (p) => Math.round(p[0] * 1e6) + ',' + Math.round(p[1] * 1e6);

/** Douglas-Peucker on [[x, y], ...]: the indexes kept. */
function simplify(xy, tol) {
    const keep = new Set([0, xy.length - 1]);
    (function cut(a, b) {
        let m = 0, at = -1;
        const vx = xy[b][0] - xy[a][0], vy = xy[b][1] - xy[a][1], l2 = vx * vx + vy * vy;
        for (let i = a + 1; i < b; i++) {
            const t = l2 ? Math.max(0, Math.min(1, ((xy[i][0] - xy[a][0]) * vx + (xy[i][1] - xy[a][1]) * vy) / l2)) : 0;
            const d = Math.hypot(xy[i][0] - xy[a][0] - vx * t, xy[i][1] - xy[a][1] - vy * t);
            if (d > m) { m = d; at = i; }
        }
        if (m > tol) { keep.add(at); cut(a, at); cut(at, b); }
    })(0, xy.length - 1);
    return Array.from(keep).sort((a, b) => a - b);
}

/** The ways round a camera in a flat frame, and an index of the ways at each node. */
function local(map, lat, lon) {
    const F = roads.frame(lat, lon), ways = map.near(lat, lon, REACH_M + 100), at = {};
    ways.forEach((w) => {
        w.xy = w.pts.map((p) => F.xy(p[0], p[1]));
        w.pts.forEach((p, i) => { const k = key(p); (at[k] || (at[k] = [])).push({ w, i }); });
    });
    return { F, ways, at };
}

/** The streets an address names: 'Рівне, просп. Миру - вул. Шевченка (в напрямку вул. Петлюри)' -> two, not where it looks. */
function streets(label) {
    return String(label || '').replace(/^[^,]*,/, '').replace(/\(?\s*[ву] напрямку.*$/i, '').replace(/перехр[а-яіїє.]*/gi, '').split(/\s*[-–]\s+|\s+[-–]\s*|\s+та\s+|[,(/]/).map((x) => x.trim()).filter((x) => x);
}

/** Where traffic passes the camera: for each driving direction { w, i, dir, p: [x, y], b } on the camera's road(s). */
function passes(L, label) {
    const names = streets(label);
    const all = [];
    L.ways.forEach((w) => {
        for (let i = 0; i + 1 < w.xy.length; i++) {
            const a = w.xy[i], b = w.xy[i + 1], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
            if (!l2) continue;
            const t = Math.max(0, Math.min(1, -(a[0] * vx + a[1] * vy) / l2)), p = [a[0] + vx * t, a[1] + vy * t], d = Math.hypot(p[0], p[1]);
            if (d > SNAP_M) continue;
            const named = names.some((x) => roads.sameStreet(w.name, x));
            all.push({ w, i, p, d, b: bearing(a, b), named, cost: d + (w.cls >= 7 ? 20 : w.cls === 6 ? 8 : 0) + (w.flags & roads.LINK ? 10 : 0) - (named ? 25 : 0) });
        }
    });
    if (!all.length) return [];
    all.sort((a, b) => a.cost - b.cost);
    const out = [], on = [all[0]];
    if (all[0].named) {
        names.forEach((x) => {
            const c = all.filter((s) => s.d < CROSS_M && roads.sameStreet(s.w.name, x))[0];
            if (c && !on.some((s) => s.w.name === c.w.name)) on.push(c);
        });
    }
    // each direction: the nearest stretch of the same road (its other carriageway is another way) going that way
    on.forEach((best) => [best.b, (best.b + 180) % 360].forEach((want) => {
        const c = all.filter((s) => (s.w === best.w || (s.w.name === best.w.name && s.w.cls === best.w.cls && !(s.w.flags & roads.LINK) === !(best.w.flags & roads.LINK))))
            .map((s) => ({ s, dir: diff(s.b, want) < 40 && !(s.w.flags & 2) ? 1 : diff(s.b + 180, want) < 40 && !(s.w.flags & 1) ? -1 : 0 }))
            .filter((x) => x.dir).sort((a, b) => a.s.d - b.s.d)[0];
        if (c) out.push({ w: c.s.w, i: c.s.i, dir: c.dir, p: c.s.p, b: c.dir > 0 ? c.s.b : (c.s.b + 180) % 360 });
    }));
    return out;
}

/** The lines back from a pass against the traffic. */
function lines(L, pass) {
    const out = [], seen = new Set();
    // { w, i: the next point upstream, dir: the traffic's, from: [x, y], s, b: the traffic's bearing there }
    const todo = [{ w: pass.w, i: pass.dir > 0 ? pass.i : pass.i + 1, dir: pass.dir, from: pass.p, s: 0, b: pass.b }];
    while (todo.length && out.length < MAX_LINES) {
        todo.sort((a, b) => a.s - b.s);
        const t = todo.shift(), line = { s: t.s, xy: [t.from] };
        let { w, i, dir, s, b } = t, p = t.from;
        for (;;) {
            const q = w.xy[i], k = key(w.pts[i]), step = dist(p, q);
            if (step > 0.3) b = bearing(q, p);
            if (s + step >= REACH_M) { const f = (REACH_M - s) / step; line.xy.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]); break; }
            s += step;
            p = q;
            line.xy.push(q);
            const visit = k + (dir > 0 ? '+' : '-') + w.id;
            if (seen.has(visit)) break;
            seen.add(visit);
            // what comes into this node: each way's stretch that traffic may take to it, and how much it turns to go on
            const on = i - dir, inner = on >= 0 && on < w.xy.length;
            const into = [];
            (L.at[k] || []).forEach((h) => [1, -1].forEach((d) => {
                if ((d === 1 && (h.w.flags & 2)) || (d === -1 && (h.w.flags & 1))) return;
                const j = h.i - d;
                if (j < 0 || j >= h.w.xy.length || (h.w === w && h.i === i)) return;
                const bb = bearing(h.w.xy[j], q), turn = diff(bb, b);
                into.push({ w: h.w, i: j, dir: d, turn, b: bb, same: !!w.name && h.w.name === w.name });
            }));
            into.sort((x, y) => x.turn - y.turn);
            const go = inner ? null : into.filter((x) => x.same && x.turn < SAME_NAME_DEG)[0] || into.filter((x) => x.turn < 60)[0];
            into.forEach((x) => { if (x !== go && x.turn < STRAIGHT_DEG) todo.push({ w: x.w, i: x.i, dir: x.dir, from: q, s, b: x.b }); });
            if (inner) i = on;
            else if (go) { w = go.w; i = go.i; dir = go.dir; b = go.b; }
            else break;
        }
        if (line.xy.length > 1) out.push(line);
    }
    return out;
}

function approaches(map, cam) {
    const L = local(map, cam[1], cam[2]);
    const out = [];
    passes(L, cam[4]).forEach((ps) => lines(L, ps).forEach((l) => {
        const keep = simplify(l.xy, SIMPLIFY_M).map((i) => L.F.ll(l.xy[i][0], l.xy[i][1]).map((v) => Math.round(v * 1e5)));
        const row = [Math.round(l.s), keep[0][0], keep[0][1]];
        for (let i = 1; i < keep.length; i++) row.push(keep[i][0] - keep[i - 1][0], keep[i][1] - keep[i - 1][1]);
        if (row.length > 3) out.push(row);
    }));
    return out;
}

function cams() {
    const all = JSON.parse(cp.execFileSync('python3', ['-c', 'import sys,json; sys.path.insert(0, sys.argv[1]); import build_packs as b; print(json.dumps(b.ua_rows()[0]))', __dirname]).toString());
    return all.map((r) => r.slice(0, 6)).sort((a, b) => Math.floor(a[1]) - Math.floor(b[1]) || a[2] - b[2]);
}

async function fetchTiles(dir, list) {
    const get = async (name) => { const r = await fetch(RELEASE + name); if (!r.ok) throw new Error(name + ': HTTP ' + r.status); return Buffer.from(await r.arrayBuffer()); };
    fs.mkdirSync(dir, { recursive: true });
    const index = JSON.parse((await get('index.json')).toString('utf8'));
    const need = new Set();
    list.forEach((c) => [-0.03, 0, 0.03].forEach((a) => [-0.03, 0, 0.03].forEach((o) => need.add(Math.floor(c[1] + a) + '_' + Math.floor(c[2] + o)))));
    for (const k of need) {
        const m = index.cells[k];
        if (!m) continue;
        const b = await get(m.file);
        if (crypto.createHash('sha256').update(b).digest('hex') !== m.sha256) throw new Error(m.file + ': checksum differs');
        fs.writeFileSync(path.join(dir, m.file), b);
    }
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
}

async function main() {
    const dir = process.argv[2], list = cams();
    if (!dir) throw new Error('usage: build_approaches.js <tiles dir> [--fetch]');
    if (process.argv.indexOf('--fetch') > 0) await fetchTiles(dir, list);
    const map = new roads.RoadMap(dir);
    const ann = {};
    JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'speedcam_ua', 'announced.json'), 'utf8')).cameras.forEach((c) => { ann[c.id] = c; });
    let built = null;
    try { built = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')).built; } catch (e) { /* tiles built here */ }
    const out = {};
    let none = [];
    list.forEach((c) => {
        const n = ann[c[0]], a = n && !n.road && n.accuracy_m > UNSURE_M ? [] : approaches(map, c);
        if (a.length) out[c[0]] = { at: [c[1], c[2]], ways: a }; else none.push(c[0]);
    });
    if (!Object.keys(out).length) throw new Error('no camera got a road: are the tiles in ' + dir + '?');
    const file = path.join(ROOT, 'data', 'speedcam_ua', 'approaches.json');
    const ids = Object.keys(out).sort();
    fs.writeFileSync(file, '{"meta": ' + JSON.stringify({ roads: built, source: 'OpenStreetMap contributors, ODbL 1.0', reach_m: REACH_M }) + ',\n"cameras": {\n'
        + ids.map((k) => JSON.stringify(k) + ': ' + JSON.stringify(out[k])).join(',\n') + '\n}}\n');
    console.log(ids.length + ' of ' + list.length + ' cameras with their roads, ' + ids.reduce((s, k) => s + out[k].ways.length, 0) + ' lines, '
        + Math.round(fs.statSync(file).size / 1024) + ' KB; without: ' + (none.join(', ') || 'none'));
}

module.exports = { streets, approaches, lines, passes, local, simplify };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
