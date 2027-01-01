'use strict';
/**
 * HUD Turn - the navigation's next turn on the HUD as an arrow in perspective, lying on the road ahead: straight on
 * far away, bending 15, 25, 35, 45 degrees as the junction comes closer and to the turn's own angle (90 for a
 * plain turn) at the junction. Styles: a glowing band, chevrons, a raised 3D arrow, the streets as a small 3D map,
 * a thin line. With the road map and the car's GPS the arrow runs along the real road (its bends) into the turn, and
 * between turns it can show the road ahead's bends alone (setting "Дорога попереду між маневрами").
 *
 * Runs in the background from start-up (app.json "autostart"): the manoeuvre from the car's navigation route box
 * (guidance.js: BMW's own route and a phone's through CarPlay / Android Auto), the car's speed to run the distance
 * down between two values, the picture (picture.js, scene.js) on the HUD through cluster-render (hud.js).
 * The page on the center screen: a live preview, a chart of the bend over the distance, the sources, the test mode.
 * Plain Node 8 (the car's 8.16.2).
 */
const mgu = require('./kit/mgu');
const scene = require('./scene');
const { picture, drawPicture, placed, fmtDist } = require('./picture');
const { Guidance, mono } = require('./guidance');
const { Demo, CASES } = require('./demo');
const { Tap } = require('./tap');
const decode = require('./decode');
const { Hud } = require('./hud');
const { PositionSource } = require('./position');
const { RoadMap } = require('./roads');
const { RoadsUpdater } = require('./roads_update');
const { Precise } = require('./osm');
const { Glide, Passage, stretch, keyOf } = require('./passage');
const { Tempo, need, approach } = require('./tempo');
const { Route } = require('./route');
const RP = require('./roadpath');
const { RulesSource } = require('./rules');
const { reportCodes, drawCodes } = require('./report');
const path = require('path');

let CANDS, POS;
try { CANDS = require('./guidance_candidates'); } catch (e) { CANDS = { list: [], note: 'guidance_candidates.js missing' }; }
try { POS = require('./position_candidates'); } catch (e) { POS = { list: [], note: 'position_candidates.js missing' }; }

const W = 1600, H = 520;
const SPEED = { iface: 'de.bmw.infotainment.vehicle.Vehicle2', field: 'statusCarSpeed2', factor: 0.015625, invalid: 65535 };
const STYLE_NAMES = { ribbon: 'Неонова стрічка', chevrons: 'Шеврони', solid: 'Обʼємна 3D-стрілка', street: 'Вулиця в 3D', minimal: 'Тонка лінія' };
const FRAME_MS = 150;
const TICK_MS = 33;       // the arrow's way: the renderer's own pace

/** The picture's settings. */
function look(settings) {
    scene.setTilt(settings.get('tilt') || 28, settings.get('textSide') === 'below' && settings.get('text') !== false ? scene.BELOW : 8);
    return { chevronSize: (settings.get('chevronSize') || 100) / 100, pulse: settings.get('pulse') || 'wave', textSide: settings.get('textSide') || 'right', style: settings.get('style') || 'chevrons', color: settings.get('color') || 'green', text: settings.get('text') !== false,
        complex: settings.get('complex') || 'auto', maxGap: settings.get('maxGap') || 200, shape: settings.get('roadShape') !== false };
}

/** What was drawn and why, one line for each change, for the QR report: a wrong arrow on a drive can be traced after it. */
function note(st, now, m, speed, held, why, color) {
    const k = m ? [m.type, m.angle, m.precise, m.exit, m.src, held, !!m.path, color].join('|') : 'off ' + why;
    if (k === st.noted) return;
    st.noted = k;
    st.story = (st.story || []).concat(new Date(now).toISOString().slice(11, 19) + ' ' + Math.round(speed) + 'km/h ' + (m ? m.type + ' ' + m.angle + (typeof m.precise === 'number' ? '/' + m.precise : '')
        + (m.dist !== null && m.dist !== undefined ? ' ' + Math.round(m.dist) + 'm' : '') + ' ' + (m.src || '') + (m.path ? ' map' : '') + (held ? ' held' : '') + ' ' + color : 'off: ' + why)).slice(-60);
}

/** How far ahead the road is shown between manoeuvres: about 10 s of driving, 120..300 m. */
const aheadLook = (kmh) => Math.max(120, Math.min(300, Math.round(kmh / 3.6 * 10 / 20) * 20));

function background(bg) {
    const { settings, signals, log } = bg;
    const st = { diag: false, speed: null, speedT: 0, view: null, test: new Demo(), testIndex: -1, frames: 0, drawMs: 0, saved: null, fix: null, fixT: 0, gpu: false, aheadUntil: 0, aheadOn: false };
    const handlers = {};
    handlers[SPEED.field] = (v) => {
        const raw = v && v.speedVehicleCentreOfGravity;
        if (typeof raw === 'number' && raw !== SPEED.invalid) { st.speed = raw * SPEED.factor; st.speedT = mono(); }
    };
    if (signals && signals.watch) Promise.resolve(signals.watch(SPEED.iface, '1', handlers, log)).catch((e) => log.warn('speed: ' + e));

    const guide = new Guidance(signals, log, CANDS.list, bg.dataDir).start().startCalls(CANDS.calls);
    // the root service that watches the network for the cluster's guidance calls (Android Auto, CarPlay), if installed
    const tap = new Tap(log, bg.dataDir).connect();
    tap.need = (bg.spec.requires || {})['hud-turn-d'] || null;
    // what to read inside the unit (rules.js): the newest of this release's, the kept and the repository's
    const rules = new RulesSource({ dir: bg.dataDir, log }).start();
    tap.rulesFrom = rules.from;
    tap.rulesInfo = rules;
    tap.setRules(rules.rules);
    rules.on('rules', (r, from) => { tap.rulesFrom = from; tap.setRules(r); });
    // Android Auto's manoeuvre from the unit's own log (aapd's DLT lines, aa.js): no phone needed
    tap.on('aa', (m) => {
        if (m) guide.set(m, 'aa.dlt');
        else if (guide.m && /^aa/.test(guide.m.src || '')) guide.set(null, 'aa');
    });
    tap.on('route', (r, src) => guide.set(decode.first(r.events), src));
    // the phone's navigation notification (Google Maps / Waze over ADB): Android Auto's turns
    tap.on('phone', (m) => {
        if (m) guide.set(m, 'phone.' + String(m.app || '').split('.').pop());
        else if (guide.m && /^phone/.test(guide.m.src || '')) guide.set(null, 'phone');
    });
    const hud = new Hud(bg.spec.id, log, () => ({
        size: settings.get('size') || 100, hudX: settings.get('hudX') || 0, hudY: settings.get('hudY') || 0,
        socketPath: bg.spec.config && bg.spec.config.socketPath,
    })).start();
    const bender = new scene.Bender(settings.get('bendRate') || 90);
    log.info('guidance candidates: ' + CANDS.list.length + (CANDS.note ? ' (' + CANDS.note + ')' : '') + '; position candidates: ' + POS.list.length);

    // the exact junction from the map: GPS fixes -> heading, the road tiles around the car
    const roadsDir = path.join(bg.dataDir || '.', 'roads');
    // the map built into the app (Western Ukraine) for the cells not downloaded: the car's apps often have no internet
    const map = new RoadMap(roadsDir, log, path.join(__dirname, 'roads_builtin.pack'));
    const precise = new Precise(map, log);
    const pos = new PositionSource(signals, log, POS.list).start();
    pos.on('fix', (fix) => { st.fix = fix; st.fixT = mono(); precise.update(fix); });
    const roadsUrl = bg.spec.config && bg.spec.config.roadsUrl;
    const updater = new RoadsUpdater({ dir: roadsDir, url: roadsUrl, log, fix: () => (settings.get('osm') !== false && settings.get('osmDownload') !== false ? st.fix : null),
        onCell: (key) => map.reload(key) }).start();

    let lastKey = '', lastPaint = 0, lastM = null;
    // the distance and the car's place on the map's road, even between the values that come once a second
    const distGlide = new Glide(), roadGlide = new Glide(), passage = new Passage(), tempo = new Tempo(), route = new Route();
    const tick = () => {
        try {
            const now = Date.now();
            const speed = st.speed !== null && mono() - st.speedT < 5000 ? st.speed : 0;
            let m = null, testName = null;
            const t = st.test.at(now);
            if (t) { m = t.m; testName = t.name; } else if (settings.get('enabled') !== false) {
                m = guide.now(speed);
                const aaSrc = m && /^aa/.test(m.src || '');
                m = route.step(m, guide.anchor ? guide.anchor.text : null, aaSrc && tap.interAt ? now - Math.max(tap.interAt, tap.step ? tap.step.t : 0) : null, speed, now, guide.state);
            }
            // a route is being followed (also when its next turn is still far): only then the road ahead may be drawn
            const onRoute = !!m && !t;
            // only near the junction: far away the arrow would only say "straight on"
            if (m && !t && m.dist !== null && m.dist !== undefined && m.dist > (settings.get('showFrom') || 800)) m = null;
            if (m && m.type === 'other' && !t) m = null;
            const fixOk = settings.get('osm') !== false && st.fix && mono() - st.fixT < 5000;
            if (m && !t && fixOk) m = precise.resolve(m);
            // the distance evenly, the turn itself with the car (kept until it is round)
            let s = t ? t.s : undefined, held = false;
            if (!t) {
                if (m) m = Object.assign({}, m, { dist: distGlide.step(keyOf(m), m.dist, speed, now) });
                const inB = passage.cur && passage.cur.m.inBearing;
                const turned = fixOk && typeof inB === 'number' && precise.heading !== null ? RP.wrap(precise.heading - inB) : null;
                const p = passage.step(m, speed, now, turned);
                m = p.m; s = p.s; held = p.held;
            }
            st.held = held;
            // between manoeuvres: the road ahead from the map, when it bends (or always, the setting), on the move
            const aheadMode = settings.get('roadAhead') || 'bends';
            if (!m && !t && onRoute && fixOk && aheadMode !== 'off' && settings.get('roadShape') !== false && speed >= 15) {
                const a = precise.ahead(aheadLook(speed));
                // shown from a bend of 20° on, kept while it is still 10° or for 2 s after
                const want = a && (aheadMode === 'always' || Math.abs(a.bend.deg) >= (st.aheadOn ? 10 : 20));
                if (want) st.aheadUntil = now + 4000;
                st.aheadOn = !!a && now < st.aheadUntil;
                if (st.aheadOn) m = { type: 'ahead', angle: 0, dist: null, road: '', path: a.path, src: 'map', bendAhead: Math.round(a.bend.deg) };
            } else st.aheadOn = false;
            const sameTurn = m && lastM && m.type === lastM.type && m.angle === lastM.angle && m.exit === lastM.exit;
            if (!sameTurn) bender.reset(m ? scene.targetBend(m.dist, m, settings.get('bendMode') || 'steps') : 0);
            lastM = m;
            const target = m ? scene.targetBend(m.dist, m, settings.get('bendMode') || 'steps') : 0;
            const bend = bender.step(target, now);
            const style = settings.get('style') || 'chevrons';
            const flow = style === 'chevrons' && settings.get('flow') !== false;
            const phase = flow ? (now % 1000) / 1000 : 0;
            // how far the car has gone along the map's road since it was worked out (its GPS fix): by the speed
            let advance = 0;
            if (m && m.path) {
                const P = m.path, real = typeof P.t === 'number', total = typeof P.sJ === 'number' ? P.sJ : P.len;
                advance = held ? total : real ? Math.min(60, speed / 3.6 * Math.max(0, mono() - P.t) / 1000) : m.advance || 0;
                // each fix works the road out from the car's new place: lean to it, no jerk
                if (real && !held && m.jk) advance = Math.max(0, total - roadGlide.step(m.jk, Math.max(0, total - advance), speed, now));
            }
            // on the way out of the turn it fades
            const out = m && s > 0 ? Math.max(0, Math.min(1, (stretch(m).end - s) / 5)) : 1;
            st.tempo = m && !held && settings.get('tempo') !== false ? tempo.step(need(m, advance, t ? 0 : speed), now) : tempo.step(0, now);
            // nearer to the turn: amber, then red; it stays red through the turn
            st.near = m && settings.get('approach') !== false ? held || s > 0 ? 2 : approach(m, t ? 50 : speed, st.near) : 0;
            st.level = Math.max(st.tempo, st.near);
            st.view = m ? { m, s, dist: held ? 0 : m.dist, passed: s > 0, bend, phase, time: now / 1000 % 1000, test: testName, target, advance } : null;
            // the road ahead with no manoeuvre a little dimmer: it shows the road, it does not say "turn"
            const lk = Object.assign(look(settings), { bright: (settings.get('hudBright') || 100) / 100 * (m && m.type === 'ahead' ? 0.75 : 1) * out });
            // near the turn, or too fast for it: amber, then red
            if (st.level) lk.color = st.level > 1 ? 'red' : 'amber';
            note(st, now, m, speed, held, route.why, lk.color);
            const gpu = hud.useGpu(settings.get('render') !== 'cpu');
            st.gpu = gpu;
            // on the GPU the arrow follows every tick (only changed uniforms go); the image under it far less often
            if (gpu && m && settings.get('showHud') !== false) hud.arrow(st.view, lk);
            // the picture under the GPU's arrow: but for the streets, a ring or a fork's other branch it is only text
            const still = gpu && m && style !== 'street' && m.type !== 'roundabout' && m.type !== 'fork' && !m.next;
            const key = m ? [m.type, m.angle, m.precise, m.exit, m.exitNumber, m.road, still ? (held || s > 0 ? 'in' : '') : s > scene.THROUGH ? Math.round(s) : '', m.next ? [m.next.type, m.next.angle, m.next.gap].join(',') : '', settings.get('complex'), settings.get('maxGap'), fmtDist(m.dist),
                still ? '' : gpu ? 'g' + Math.round(bend / 5) : Math.round(bend * 2), flow && !gpu ? Math.round(phase * 8) : 0, style === 'chevrons' && !gpu && settings.get('pulse') && settings.get('pulse') !== 'off' ? Math.round(now / 100) : 0, settings.get('pulse'),
                lk.color, settings.get('text'), Math.round(lk.bright * 20), settings.get('tilt'), settings.get('chevronSize'), settings.get('textSide'), m.geo ? 'geo' : '',
                !still && m.path && settings.get('roadShape') !== false ? Math.round(advance) + ':' + Math.round(m.path.len) : ''].join('|') : 'off';
            if (key === lastKey || now - lastPaint < (gpu && !(s > scene.THROUGH) ? FRAME_MS * 3 : FRAME_MS)) return;
            lastKey = key;
            lastPaint = now;
            if (!m || settings.get('showHud') === false) { hud.show(null); return; }
            const t0 = Date.now();
            const cv = picture(st.view, gpu ? Object.assign({ arrow: false }, lk) : lk);
            st.drawMs = Date.now() - t0;
            st.frames++;
            hud.show(cv, gpu ? { view: st.view, look: lk } : null);
        } catch (e) { log.warn('tick: ' + (e && e.stack || e)); }
    };
    setInterval(tick, TICK_MS);
    // the chevrons' run: only their phase and pulse go, a few bytes. Twice as often as the renderer draws (30 a second),
    // so each of its pictures has a fresh one: at 20 a second every third picture stood still
    setInterval(() => {
        if (!st.view || !st.gpu) return;
        const now = Date.now();
        hud.run(settings.get('flow') !== false ? (now % 1000) / 1000 : null, now / 1000 % 1000);
    }, 16);
    process.on('exit', () => hud.stop());
    return { st, guide, hud, precise, updater, map, tap, rules, pos };
}

/** The chart: the bend in degrees over the distance to the junction, this manoeuvre's curve and where the car is. */
function chart(cv, x, y, w, h, view, mode, L) {
    const dim = '#8a93a0', grid = [48, 54, 64, 255], col = [39, 211, 255, 255];
    cv.roundRect(x, y, w, h, 14, [16, 19, 24, 255]);
    L('ВИГИН СТРІЛКИ ЗА ВІДСТАННЮ', x + 20, y + 32, 20, dim);
    const px = x + 70, py = y + 50, pw = w - 100, ph = h - 100, maxD = 500, maxA = 180;
    const X = (d) => px + pw * (1 - Math.min(d, maxD) / maxD), Y = (a) => py + ph * (1 - Math.min(Math.abs(a), maxA) / maxA);
    [0, 45, 90, 135, 180].forEach((a) => { cv.fillRect(px, Y(a), pw, 1, grid); L(a + '°', x + 16, Y(a) + 7, 16, dim); });
    [500, 400, 300, 200, 100, 0].forEach((d) => { cv.fillRect(X(d), py, 1, ph, grid); L(d + ' м', X(d) - 20, py + ph + 26, 16, dim); });
    const m = view && view.m ? view.m : { type: 'turn', angle: 90 };
    const pts = [];
    for (let d = maxD; d >= 0; d -= 4) pts.push([X(d), Y(scene.targetBend(d, m, mode))]);
    cv.stroke(pts, 3, col);
    if (view && view.m && view.dist !== null && view.dist !== undefined) {
        const cx = X(view.dist), cy = Y(view.bend);
        cv.circle(cx, cy, 9, [255, 255, 255, 255]);
        cv.circle(cx, cy, 5, col);
    }
}

/** The map and the GPS in one line: { text, level: 0 nothing, 1 GPS and a map, 2 the exact turn }. */
function mapLine(core) {
    const st = core.st, ps = core.precise.stat, us = core.updater.state, bi = core.map && core.map.builtin;
    const fixOk = st.fix && mono() - st.fixT < 5000;
    return { level: ps.angle !== null ? 2 : fixOk && (us.have.length || bi) ? 1 : 0,
        text: (fixOk ? 'GPS є' : st.fix ? 'GPS мовчить ' + Math.round((mono() - st.fixT) / 1000) + ' с' : 'немає GPS') + ' · тайлів ' + us.have.length + (bi ? ' + вбудовано ' + bi.count + ' (' + (bi.info.region || '') + ')' : '') + (us.getting ? ' · завантажую ' + us.getting : '') + (us.error ? ' · ' + us.error.slice(0, 30) : '')
            + (ps.matched ? ' · дорога: ' + ps.matched : '') + (ps.angle !== null ? ' · точний кут ' + ps.angle + '°' : '')
            + (ps.path ? ' · форма до повороту ' + ps.path.m + ' м, вигин ' + ps.path.bend + '°' : '') + (ps.ahead ? ' · попереду ' + ps.ahead.m + ' м, вигин ' + ps.ahead.bend + '° за ' + ps.ahead.at + ' м' : '')
            + (ps.ms ? ' · ' + ps.ms + ' мс' : '') };
}

/**
 * The sources on one page, for a photo when the arrow does not come on a drive: every member watched, how many
 * values came and how many were read as a route box, the shape of the last value (its keys and types, never the
 * values), and what the route box's services offer on this unit (store_build.py lists them at install).
 */
function diagnostics(cv, L0, core, version) {
    // the kit's font has no arrows
    const L = (s, x, y, size, c) => L0(String(s).replace(/→/g, '>').replace(/←/g, '<'), x, y, size, c);
    const dim = '#8a93a0', ok = '#2fd27a', warn = '#ffb31a', bad = '#ff4040';
    L('ДІАГНОСТИКА ДЖЕРЕЛ · ' + (CANDS.built || '') + ' · ' + (CANDS.note || ''), 40, 30, 18, dim);
    // what the whole thing hangs on, first: the versions, whether Android Auto's turns can come, the map and the GPS
    const h = core.tap ? core.tap.health() : { ok: false, text: '' };
    L('HUD Turn ' + (version || '?') + ' · служба ' + ((core.tap && core.tap.hello || {}).version || 'немає') + ' · ANDROID AUTO: ' + h.text, 40, 56, 22, h.ok ? ok : h.ok === null ? warn : bad);
    const ml = mapLine(core);
    L('МАПА OSM: ' + ml.text, 40, 80, 17, ml.level === 2 ? ok : ml.level ? warn : '#ffffff');
    let y = 102;
    const ps = core.pos ? core.pos.status() : [];
    L('GPS: ' + (ps.length ? ps.slice(0, 4).map((c) => c.name.split('.').slice(-2).join('.') + ' ' + c.count + '/' + (c.count + c.misses) + (c.inUse ? ' (беру)' : '') + (c.error ? ' ' + c.error.slice(0, 30) : c.count ? '' : c.shape ? ' ' + c.shape.slice(0, 40) : '')).join(' · ') : 'джерел не знайдено при встановленні'), 40, y, 14, dim);
    y += 18;
    // the network service first: whether the cluster's guidance calls are seen at all
    (core.tap ? core.tap.lines() : []).forEach((l, i) => {
        if (y > 400) return;
        const big = !/^ {3}/.test(l);
        L(l.slice(0, big ? 170 : 200), 40, y, big ? 17 : 14, big ? (/ПОМИЛКА|не встановлена|немає/.test(l) ? bad : /РОЗІБРАНО/.test(l) ? ok : '#9fe0ff') : dim);
        y += big ? 19 : 16;
    });
    const all = core.guide.status();
    // probes (members named like a turn in other services) only when something came from them
    const rows = all.filter((c) => c.role !== 'probe' || c.count > 0);
    rows.forEach((c) => {
        if (y > 440) return;
        const col = c.error ? bad : c.hits ? ok : c.count ? warn : '#ffffff';
        const tag = c.role === 'state' ? 'S ' : c.role === 'probe' ? 'P ' : c.kind === 'method' ? 'M ' : 'L ';
        L(tag + c.name + (c.sig !== null && c.sig !== undefined ? '(' + c.sig + ')' : '') + (c.view ? ' [' + c.view + ']' : '') + ' · ' + c.hits + '/' + c.count
            + (c.age !== null ? ' · ' + c.age + ' с' : '') + (c.error ? ' · ' + c.error.slice(0, 60) : ''), 40, y, 17, col);
        y += 19;
        // what was sent (a call) and the last value's shape, up to 2 lines of 160 characters
        const sh = (c.args ? '→ ' + c.args + (c.shape ? '  ← ' : '') : '') + (c.shape || '');
        for (let i = 0; i < sh.length && i < 320 && y < 460; i += 160) { L('   ' + sh.slice(i, i + 160), 40, y, 14, dim); y += 16; }
    });
    const quiet = all.filter((c) => c.role === 'probe' && !c.count).length;
    const probes = CANDS.probes || [];
    L('ІНШІ ДЖЕРЕЛА ПОВОРОТІВ НА БЛОЦІ (' + probes.length + (quiet ? ', ' + quiet + ' слухаю, мовчать' : '') + '):', 40, y + 4, 16, dim);
    y += 22;
    // the projection managers and the cluster's guidance service in full first, then the other matches
    const proj = CANDS.projection || [];
    for (let i = 0; i < proj.length && y < 516; i += 3) { L(proj.slice(i, i + 3).join('   '), 40, y, 14, '#9fe0ff'); y += 17; }
    for (let i = 0; i < probes.length && y < 516; i += 4) { L(probes.slice(i, i + 4).join('   '), 40, y, 14, '#ffffff'); y += 17; }
}

/** The QR report's lines: the app's state, then all the service knows (tap.report). No position: none is needed. */
function report(core, ctx) {
    const st = core.st, g = core.guide;
    const out = ['== app', 'hud_turn ' + (ctx.spec && ctx.spec.version) + ' ' + new Date().toISOString(),
        'guide ' + JSON.stringify(g.m || null).slice(0, 280),
        'tempo ' + st.tempo + ' held ' + st.held + ' speed ' + st.speed + ' gpu ' + st.gpu + ' frames ' + st.frames + ' fix ' + (st.fix ? 'yes' : 'no'),
        'gps ' + (core.pos ? core.pos.status().map((c) => c.name + ' ' + c.count + '/' + (c.count + c.misses) + (c.scale ? ' ' + c.scale : '') + (c.error ? ' ' + c.error : '')).join(' ; ').slice(0, 280) : '-'),
        'rules ' + (core.rules ? core.rules.from + ' v' + core.rules.rules.version + ' host=' + core.rules.host + ' err=' + core.rules.error : '-'),
        'roads ' + JSON.stringify(core.updater && core.updater.state ? { error: core.updater.state.error, have: (core.updater.state.have || []).length, last: core.updater.state.last } : null),
        'roads built-in ' + JSON.stringify(core.map && core.map.builtin ? { region: core.map.builtin.info.region, cells: core.map.builtin.count, built: core.map.builtin.info.built, used: core.map.from } : null)
            + ' precise ' + JSON.stringify(core.precise ? core.precise.stat : null)];
    out.push('== shown');
    (st.story || []).forEach((l) => out.push('A ' + l));
    g.status().forEach((c) => out.push(('src ' + c.role + ' ' + c.name + ' ' + c.hits + '/' + c.count + ' ' + (c.error || '') + ' ' + (c.shape || '')).slice(0, 290)));
    // the newest last: the report keeps the end when it does not all fit
    return (core.tap ? core.tap.report() : []).concat(out);
}

/** The QR report on the page: two codes, which ones, what to do. */
function qrPage(cv, L, st) {
    const dim = '#8a93a0', n = st.codes.length;
    const w = drawCodes(cv, st.codes, st.qr, 30, 16, 488);
    const x = 30 + w + 10;
    L('QR-ЗВІТ', x, 70, 34);
    L('Коди ' + (st.qr + 1) + (st.qr + 1 < n ? '–' + Math.min(n, st.qr + 2) : '') + ' з ' + n, x, 116, 26);
    const two = st.qr + 1 < n;
    [two ? 'Сфотографуй обидва коди одним фото.' : 'Сфотографуй код.', 'Потім натисни «Діагностика джерел»:', st.qr + 2 < n ? 'будуть наступні коди.' : 'звіт закриється.',
        '', 'У кодах усе, що бачать додаток і служба:', 'рядки DLT, aapd, правила, розбір AA.', 'Позиції машини там немає.'].forEach((t, i) => L(t, x, 170 + i * 30, 20, dim));
}

mgu.run({
    background,
    async start(ctx) {
        const { ui, settings } = ctx;
        const core = ctx.background || background(ctx);
        const st = core.st;
        // the buttons keep the labels the build put in the screen description: written again here (Cyrillic goes
        // through the kit's shared dynamic string slots) they came up empty when the app was opened again (0.4.1)
        ui.onClick('BTN_TEST', () => { st.testIndex = (st.testIndex + 1) % CASES.length; st.test.start(st.testIndex); ctx.log.info('test: ' + CASES[st.testIndex].name); });
        ui.onClick('BTN_DEMO', () => { st.test.start('all'); ctx.log.info('test: all'); });
        ui.onClick('BTN_STYLE', () => {
            const list = scene.STYLES, cur = settings.get('style') || 'chevrons';
            settings.set('style', list[(list.indexOf(cur) + 1) % list.length]);
            if (!st.test.active) st.test.start(Math.max(0, st.testIndex));
        });
        ui.onClick('BTN_SAMPLE', () => { st.saved = core.guide.saveSample() || 'немає даних'; });
        // the diagnostics button: the page of text, then the QR report two codes at a time, then off
        ui.onClick('BTN_DIAG', () => {
            if (!st.diag) { st.diag = 1; return; }
            if (st.diag === 1) {
                st.codes = reportCodes(report(core, ctx), 'hud_turn-report ' + (ctx.spec && ctx.spec.version || ''));
                st.qr = 0;
                st.diag = 2;
                return;
            }
            st.qr += 2;
            if (st.qr >= st.codes.length) { st.diag = 0; st.codes = null; }
        });

        const render = async () => {
            const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
            const L = (s, x, y, size, c) => cv.text(String(s), x, y, size, c || '#ffffff', { literal: true });
            if (st.diag === 2 && st.codes) { qrPage(cv, L, st); await ui.image('MAIN_GFX', cv); return; }
            if (st.diag) { diagnostics(cv, L, core, ctx.spec && ctx.spec.version); await ui.image('MAIN_GFX', cv); return; }
            const dim = '#8a93a0', ok = '#2fd27a', warn = '#ffb31a', bad = '#ff4040';
            const style = settings.get('style') || 'chevrons', mode = settings.get('bendMode') || 'steps';
            L('HUD Turn', 40, 56, 44);
            L('Стиль: ' + STYLE_NAMES[style] + ' · вигин: ' + (mode === 'smooth' ? 'плавно' : 'кроками 15/25/35/45°'), 300, 54, 22, dim);
            // the preview: what the HUD shows now (or an example), on black like the glass
            const view = st.view || { m: { type: 'turn', angle: 90, road: 'приклад' }, dist: 120, bend: scene.targetBend(120, { type: 'turn', angle: 90 }, mode) };
            const pw = 540, k = pw / scene.SIZE[0], ph = Math.round(scene.SIZE[1] * k);
            cv.roundRect(36, 80, pw + 8, ph + 8, 12, [0, 0, 0, 255]);
            if (cv.clip) cv.clip(40, 84, pw, ph);
            const plk = look(settings);
            if (st.view && st.level) plk.color = st.level > 1 ? 'red' : 'amber';
            drawPicture(placed(cv, 40, 84, k), view, plk);
            if (cv.noclip) cv.noclip();
            if (!st.view) L('приклад (немає маршруту)', 56, 84 + ph - 12, 18, dim);
            chart(cv, 610, 80, 950, ph + 8, st.view, mode, L);
            // five rows under the preview: all of them on the page (H), the map's too
            let y = 84 + ph + 40;
            const v = st.view;
            L('ЗАРАЗ', 40, y, 20, dim);
            L(v ? (v.test ? 'Тест: ' + v.test : v.m.type === 'ahead' ? 'дорога попереду, вигин ' + v.m.bendAhead + '°' : v.m.type + ' ' + (v.m.angle || 0) + '°') + (v.dist !== null && v.dist !== undefined ? ' · ' + fmtDist(v.dist) + ' · вигин ' + Math.round(v.bend) + '°' : '') + (v.m.road ? ' · ' + v.m.road : '') + (v.m.path ? ' · за формою дороги' : '') + (v.passed ? ' · у повороті' : '') + (st.tempo ? ' · зашвидко' : '')
                : 'маневру немає' + (st.speed !== null ? ' · ' + Math.round(st.speed) + ' км/год' : ''), 180, y, 26, v ? (v.test ? warn : ok) : '#ffffff');
            y += 32;
            const hs = core.hud.status();
            L('HUD', 40, y, 20, dim);
            L((hs.connected ? 'cluster-render є · ' + hs.size + ' · ' + hs.layer : 'немає cluster-render') + ' · ' + (st.gpu ? 'GPU ' + hs.gpu : 'CPU') + ' · кадрів ' + st.frames + ' · ' + st.drawMs + ' мс/кадр', 180, y, 20, hs.connected ? ok : bad);
            y += 30;
            // where the turns come from, and what is wrong when they can't: in words, so nobody has to read the diagnostics
            const he = core.tap ? core.tap.health() : { ok: false, text: 'немає' };
            L('ПОВОРОТИ', 40, y, 20, dim);
            L(('Android Auto: ' + he.text).slice(0, 118), 180, y, 22, he.ok ? ok : he.ok === null ? warn : bad);
            y += 30;
            const gs = core.guide.status().filter((c) => c.role === 'list' && c.hits);
            L('BMW / CarPlay: ' + (gs.length ? gs.map((c) => c.name + ' · ' + c.hits + '/' + c.count).join(', ').slice(0, 90) : 'нічого не надсилали'), 180, y, 18, gs.length ? ok : dim);
            y += 28;
            L('МАПА OSM', 40, y, 20, dim);
            const ml = mapLine(core);
            L(ml.text.slice(0, 150), 180, y, 18, settings.get('osm') === false ? dim : ml.level === 2 ? ok : ml.level ? warn : '#ffffff');
            if (st.saved) L('Збережено: ' + st.saved, 1100, 446, 20, warn);
            await ui.image('MAIN_GFX', cv);
        };
        ctx.loop('MAIN', 4, render);
    },
});
