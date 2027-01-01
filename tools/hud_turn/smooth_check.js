'use strict';
/**
 * node tools/hud_turn/smooth_check.js [appRoot] [seconds] [load] - how evenly the chevrons run: the built app on a made-up
 * drive in Lviv (the built-in map, GPS, Android Auto's lines as hud-turn-d passes them) in a process of its own, and a
 * stand-in for cluster-render here that notes when each new phase comes and how many bytes go with the picture.
 * appRoot: another checkout to compare with. load: that many busy processes on the app's CPU core, for a slow unit.
 * Needs the default look (chevrons, GPU). Nothing here runs in the car.
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const net = require('net');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
const POS = 'de.bmw.infotainment.navigation.positioning.CarPosition', SPD = 'de.bmw.infotainment.vehicle.Vehicle2';

function child() {
    const root = process.env.SMOOTH_TMP, secs = Number(process.env.SMOOTH_S), stage = path.join(root, 'dist', 'hud_turn'), js = path.join(stage, 'source', 'javascript');
    const roads = require(path.join(js, 'roads'));
    const map = new roads.RoadMap('/nonexistent', null, path.join(js, 'roads_builtin.pack'));
    // a street with a junction 300 m or more on
    let seed = 11, walk = null, j = null, bearing = 0;
    const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    while (!j) {
        const lat = 49.835 + (rnd() - 0.5) * 0.05, lon = 24.02 + (rnd() - 0.5) * 0.07, near = map.near(lat, lon, 150).filter((w) => w.cls <= 8 && !(w.flags & roads.ROUND));
        if (!near.length) continue;
        const w = near[0], F = roads.frame(w.pts[0][0], w.pts[0][1]), q = F.xy(w.pts[1][0], w.pts[1][1]);
        bearing = (Math.atan2(q[0], q[1]) * 180 / Math.PI + 360) % 360;
        if (w.flags & 2) continue;
        const at = { way: w, i: 0, t: 0.5, dir: 1, bearing };
        walk = map._walk.length > 3 ? map._walk(at, 900, map.near(lat, lon, 1100), 60) : map._walk(at, 900, 60); // 0.14.0 and before: the ways too
        j = walk.nodes.find((n) => n.along > 300 && n.along < 600 && n.outs.length >= 2 && !n.inRound);
    }
    const subs = {};
    let tap = () => {};
    process.env.HUD_TURN_TAP = path.join(root, 'tap.sock');
    net.createServer((c) => { c.on('error', () => {}); c.on('data', () => {}); tap = (o) => c.write(JSON.stringify(o) + '\n');
        tap({ ev: 'hello', version: '0.8.0', services: [], info: {} }); tap({ ev: 'inside', dlt: 'connected', dltOk: true, journal: 'following', lines: 1, found: [], aapdAge: 1 }); }).listen(process.env.HUD_TURN_TAP);
    const { headUnit } = require(path.join(root, 'kit', 'tools', 'hu-stub'));
    const quiet = { info() {}, warn: (m) => console.error('warn ' + m), error: (m, e) => console.error('error ' + m + ' ' + (e && e.stack)), debug() {} };
    const hu = headUnit(stage, { dataDir: path.join(root, 'data'), fresh: true, sets: {}, image() {}, log: quiet });
    hu.ctx.signals = { watch: async (iface, inst, h) => { (subs[iface] = subs[iface] || []).push(h); return { iface, available: true, error: null }; } };
    hu.ctx.log = quiet;
    hu.ui.text = async () => {};
    const feed = (iface, v) => (subs[iface] || []).forEach((h) => Object.keys(h).forEach((k) => { if (typeof h[k] === 'function') h[k](v); }));
    hu.start();
    const t0 = Date.now(), from = Math.max(0, j.along - secs * 13.9 - 20), at = () => from + (Date.now() - t0) / 1000 * 13.9;
    const line = (t) => tap({ ev: 'dlt', src: 'dlt AAPD/CNAV', text: t });
    setInterval(() => {
        const p = roads.pointAt(walk.pts, at()), ll = walk.F.ll(p[0], p[1]);
        feed(POS, { latitude: Math.round(ll[0] * 1e7), longitude: Math.round(ll[1] * 1e7) });
        feed(SPD, { speedVehicleCentreOfGravity: Math.round(50 / 0.015625) });
    }, 200);
    setInterval(() => {
        const m = Math.max(5, Math.round((j.along - at()) / 10) * 10);
        line('Impl::convertToGuidanceEvent:390: [T1] Maneuver: NORMAL_RIGHT');
        line('GuidingDataHandler::onProjectedCurrentPosition:243: [T1] mSessionActive = true , position= AndroidAutoNavigationCurrentPosition { currentRoad= , stepDistance= AndroidAutoNavigationStepDistance { distance= AndroidAutoNavigationDistance { meters= ' + m + ' , displayUnits= CINEMO_ANDROIDAUTO_NAVIGATION_DISTANCEUNIT_METERS , displayValue= ' + m + ' } , timeToStepSeconds= 7 } }');
        line('GuidingDataHandler::onProjectedCurrentPosition:265: [T1] Now calling updateEventsOnRoute() with event = [ Intersection { uid = 2 , description = , formattedDistance = { rawDistance = 1 , distance = ' + m + ' , distanceUnit = METER } , travelTime = 7 , direction = RIGHT } 10 ]');
    }, 1000);
    const c0 = process.cpuUsage();
    setTimeout(() => { const c = process.cpuUsage(c0); console.log('CPU ' + ((c.user + c.system) / 1e4 / (secs)).toFixed(1) + ' % of a core'); process.exit(0); }, secs * 1000);
}

function main() {
    const secs = Number(process.argv[3]) || 20, load = Number(process.argv[4]) || 0, tmp = fs.mkdtempSync('/tmp/hud-smooth-');
    cp.execSync('tar -C "' + ROOT + '" --exclude=.git --exclude=dist --exclude=preview --exclude="apps/*/kit" --exclude="apps/speedcam_ua/packs" -cf - . | tar -C "' + tmp + '" -xf -');
    const f = (id) => ({ dataRef: id, getter: { id: 1 }, notifier: { id: 2 } });
    fs.writeFileSync(path.join(tmp, 'catalog.json'), JSON.stringify({
        interfaces: { [POS]: { serviceId: 5, version: 1, fields: { currentPosition: f('Geo') } }, [SPD]: { serviceId: 4, version: 1, fields: { statusCarSpeed2: f('Spd') } } },
        instanceIDs: { [POS]: { 1: 1 }, [SPD]: { 1: 1 } },
        datatypes: { Geo: { type: 'struct', members: [{ name: 'latitude', dataRef: 'Int32' }, { name: 'longitude', dataRef: 'Int32' }] }, Spd: { type: 'struct', members: [{ name: 'speedVehicleCentreOfGravity', dataRef: 'UInt16' }] } } }));
    cp.execSync('python3 tools/store_build.py --preview-only hud_turn', { cwd: tmp, env: Object.assign({}, process.env, { MGU_SOMEIP_CATALOG: path.join(tmp, 'catalog.json') }), stdio: 'ignore' });
    const spec = path.join(tmp, 'dist', 'hud_turn', 'source', 'javascript', 'kit', 'app-spec.json'), rt = JSON.parse(fs.readFileSync(spec, 'utf8'));
    rt.config.socketPath = path.join(tmp, 'render.sock');
    fs.writeFileSync(spec, JSON.stringify(rt));
    try { fs.mkdirSync(path.join(tmp, 'data')); } catch (e) { /* there */ }
    const marks = [], images = [];
    let path96 = 0;
    net.createServer((sock) => {
        let buf = Buffer.alloc(0);
        sock.on('error', () => {});
        sock.on('data', (d) => {
            buf = Buffer.concat([buf, d]);
            while (buf.length >= 5 && buf.length >= 4 + buf.readUInt32LE(0)) {
                const len = buf.readUInt32LE(0), type = buf[4], body = buf.slice(5, 4 + len), t = Date.now();
                buf = buf.slice(4 + len);
                if (type === 0x46) { images.push([t, len]); continue; }
                if (type !== 0x4a) continue;
                const m = JSON.parse(body.toString('utf8'));
                if (m.op === 'hello') { const b = Buffer.from(JSON.stringify({ ev: 'hello', proto: 1, backend: 'id7', targets: 'hud:800x480' })), h = Buffer.alloc(5); h.writeUInt32LE(b.length + 1, 0); h[4] = 0x4a; sock.write(Buffer.concat([h, b])); }
                if (m.op === 'uniform' && m.name === 'u_phase') marks.push([t, Number(m.v)]);
                if (m.op === 'uniform' && m.name === 'u_path') path96++;
            }
        });
    }).listen(rt.config.socketPath, () => {
        const args = ['-c', '3', process.execPath, __filename], busy = [];
        for (let i = 0; i < load; i++) busy.push(cp.spawn('taskset', ['-c', '3', process.execPath, '-e', 'for(;;);'], { stdio: 'ignore' }));
        const ch = cp.spawn('taskset', args, { env: Object.assign({}, process.env, { SMOOTH_TMP: tmp, SMOOTH_S: String(secs) }), stdio: ['ignore', 'inherit', 'inherit'] });
        ch.on('exit', () => {
            busy.forEach((b) => b.kill());
            // what the renderer would show: at each of its own 30 pictures a second, the newest phase it has
            const shown = [];
            for (let t = marks[0][0], i = 0; t < marks[marks.length - 1][0]; t += 1000 / 30) { while (i + 1 < marks.length && marks[i + 1][0] <= t) i++; shown.push(marks[i][1]); }
            const st = []; for (let i = 1; i < shown.length; i++) st.push((((shown[i] - shown[i - 1]) % 1) + 1) % 1 * 1000);
            const mean = st.reduce((a, b) => a + b, 0) / st.length, sd = Math.sqrt(st.reduce((a, b) => a + (b - mean) * (b - mean), 0) / st.length);
            const gap = marks.slice(1).map((m, i) => m[0] - marks[i][0]).sort((a, b) => a - b), q = (p) => gap[Math.min(gap.length - 1, Math.floor(gap.length * p))];
            const s = (marks[marks.length - 1][0] - marks[0][0]) / 1000, kb = images.reduce((a, b) => a + b[1], 0) / 1024;
            console.log(marks.length + ' phases in ' + s.toFixed(1) + ' s (' + (marks.length / s).toFixed(1) + '/s); gap ms: median ' + q(0.5) + ', 95 % ' + q(0.95) + ', max ' + q(1)
                + '; motion per shown frame ' + mean.toFixed(0) + ' ms ±' + sd.toFixed(1) + ', still frames ' + (100 * st.filter((x) => x < 1).length / st.length).toFixed(0) + ' %, jumps over 80 ms: ' + st.filter((x) => x > 80).length);
            console.log('pictures ' + images.length + ', ' + (kb / s).toFixed(0) + ' KB/s, biggest ' + Math.round(Math.max.apply(null, images.map((x) => x[1]).concat(0)) / 1024) + ' KB; the way sent ' + (path96 / s).toFixed(1) + '/s');
            cp.execFileSync('rm', ['-rf', tmp]);
            process.exit(0);
        });
    });
}

if (process.env.SMOOTH_TMP) child(); else main();
