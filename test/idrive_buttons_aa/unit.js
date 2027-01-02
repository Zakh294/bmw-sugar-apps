'use strict';
/**
 * iDrive Buttons AA without a car: each part alone, then the whole engine on a made-up car, all on a made-up clock. Also on Node 8.
 *   node test/idrive_buttons_aa/unit.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const APP = path.join(__dirname, '..', '..', 'apps', 'idrive_buttons_aa');

// ---- the clock ----
let T = 1000, timers = [], ids = 0;
global.setTimeout = (fn, ms) => { const t = { id: ++ids, at: T + (ms || 0), fn, unref() {} }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
process.hrtime = () => [Math.floor(T / 1000), (T % 1000) * 1e6];
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
async function run(ms) {
    const end = T + ms;
    await flush();
    for (;;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!next) break;
        timers = timers.filter((t) => t !== next);
        T = Math.max(T, next.at); next.fn(); await flush();
    }
    T = end;
}
const A = require(APP + '/actions'), { createAa, argsFor, pick, describe } = require(APP + '/aa'), { createVolume, mainSink } = require(APP + '/volume');
const { createGestures, createMode, lengthFor } = require(APP + '/touchpad'), { createGate } = require(APP + '/gate'), labels = require(APP + '/labels'), view = require(APP + '/view');
const { createEngine, IF, PRESS, HOLD, PAD } = require(APP + '/engine'), applog = require(APP + '/applog');
const spec = require(APP + '/app.json');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ibaa-'));
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('app.json has the same actions as actions.js, every setting an English name', () => {
    const item = (k) => spec.settings.find((s) => s.key === k), ids = (k) => item(k).options.map((o) => o[0]);
    Object.keys(PRESS).forEach((k) => assert.deepStrictEqual(ids(PRESS[k]), ['bmw'].concat(A.BUTTON), k));
    Object.keys(HOLD).forEach((k) => assert.deepStrictEqual(ids(HOLD[k]).slice(1), A.BUTTON, k));
    Object.keys(PAD).forEach((k) => assert.deepStrictEqual(ids(PAD[k]), ['none'].concat(A.GESTURE), k));
    assert.deepStrictEqual(ids('aaAgain'), ['none'].concat(A.AGAIN)); assert.deepStrictEqual([item('padSens').steps[0], item('padSens').steps.slice(-1)[0], item('padSens').default], [0, 100, 50]); Object.keys(item('padSens').aliases).forEach((k) => assert(item('padSens').steps.indexOf(item('padSens').aliases[k]) >= 0));
    assert(!A.BUTTON.some(A.isVolume), 'the volume is for gestures only');
    spec.settings.forEach((s) => { assert(labels.EN[s.key], s.key); if (s.options) assert(s.options.some((o) => o[0] === s.default), s.key); (s.options || []).forEach((o) => { if (A.NAMES[o[0]]) assert.strictEqual(o[1], A.NAMES[o[0]][0]); }); });
    assert.deepStrictEqual([item('navPress').default, item('padUp').default, item('padDown').default, item('padLeft').default, item('padRight').default, item('padDouble').default], ['aa', 'volup', 'voldown', 'prev', 'next', 'aa']);
    [spec.description, spec.texts.uk.description].forEach((d) => { assert(d.length <= 1000); assert(d.indexOf(spec.version) > 0); });
    assert(spec.autostart === true);
    view.setLanguage('en'); assert.strictEqual(labels.value(item('navPress'), 'aamaps', true), 'AA: maps'); assert.strictEqual(labels.value(item('padSens'), 45, true), '45 %'); assert.strictEqual(labels.value(item('navPress'), 'bmw'), 'BMW\'s own');
    view.setLanguage('uk'); assert.strictEqual(labels.value(item('navPress'), 'bmw', true), 'Як у BMW'); assert.strictEqual(labels.value(item('navPress'), 'bmw'), 'Як у BMW: мапа');
});

// ---- Android Auto ----
const SCHEMA = { t: 'Struct', e: [{ n: 'appModule', t: 'Enum', e: { AndroidAuto: 0, AndroidAutoMedia: 1, AndroidAutoNavigation: 2 } }] };
test('the request is filled in from the unit\'s own description', () => {
    assert.deepStrictEqual(argsFor(SCHEMA, 'main'), { appModule: 'AndroidAuto' });
    assert.deepStrictEqual(argsFor(SCHEMA, 'maps'), { appModule: 'AndroidAutoNavigation' });
    assert.deepStrictEqual(argsFor(SCHEMA, 'music'), { appModule: 'AndroidAutoMedia' });
    assert.deepStrictEqual(argsFor(SCHEMA, 'phone'), { appModule: 'AndroidAuto' }, 'no part for the phone: the main screen');
    assert.strictEqual(pick({ INVALID: 0, NAVIGATION: 1, MAIN: 2, COMMUNICATION: 3 }, 'main'), 'MAIN');
    assert.strictEqual(pick({ INVALID: 0, NAVIGATION: 1, MAIN: 2, COMMUNICATION: 3 }, 'phone'), 'COMMUNICATION');
    assert.deepStrictEqual(argsFor({ t: 'Struct', e: [{ n: 'ui', t: 'Struct', e: [{ n: 'id', t: 'UInt8' }, { n: 's', t: 'String' }] }, { n: 'on', t: 'Boolean' }, { n: 'l', t: 'Array' }] }, 'main'), { ui: { id: 0, s: '' }, on: true, l: [] });
    assert.deepStrictEqual(argsFor(null, 'main'), {});
    assert.strictEqual(describe(SCHEMA), 'appModule: AndroidAuto|AndroidAutoMedia|AndroidAutoNavigation');
});
function phone(o) {
    const c = { asked: [], screens: [], none: 0, saved: null, log: [] };
    c.aa = createAa(Object.assign({ schema: () => SCHEMA, request: (a) => { c.asked.push(a.appModule); return c.refuse ? Promise.reject(new Error(c.refuse)) : Promise.resolve({}); }, screen: (x) => { c.screens.push(x.visibleContext); return Promise.resolve({ errorCode: 'OK' }); },
        none: () => { c.none++; }, bmw: [20000, 20027], saved: null, save: (x) => { c.saved = x; }, setTimeout, now: () => T, log: (l) => c.log.push(l) }, o || {}));
    c.front = (id) => c.aa.onFront({ visibleContext: id, focusIndex: 3, listIndex: 0 });
    return c;
}
test('Android Auto: asked; not without a phone; the car\'s own screen over it: asked again, twice at most', async () => {
    const c = phone();
    assert.strictEqual(c.aa.connected(), null);
    c.aa.onVisibility({ main: false, media: false }); await c.aa.open('main');
    assert.deepStrictEqual([c.asked.length, c.none], [0, 1]);
    c.aa.onVisibility({ main: true }); await c.aa.open('maps'); assert.deepStrictEqual(c.asked, ['AndroidAutoNavigation']);
    c.front(25000); c.aa.onApp({ currentActiveApplication: 'AndroidAuto' }); await run(5000);
    assert.strictEqual(c.aa.learned(), 25000, 'its screen, by the application\'s name'); assert.strictEqual(c.asked.length, 1); assert.strictEqual(c.aa.shown(), true);
    c.front(20027); await c.aa.open('main'); await run(5000); assert.strictEqual(c.asked.length, 4, 'BMW\'s map stayed: two more');
    await c.aa.open('main'); c.aa.cancel(); await run(5000); assert.strictEqual(c.asked.length, 5, 'the driver went on: none');
    await c.aa.open('main'); await run(300); c.front(25000); await run(5000); assert.strictEqual(c.asked.length, 6);
});
test('Android Auto refused: by its screen\'s number, once that is known; taught by hand', async () => {
    const c = phone(); c.refuse = 'E_NOT_ALLOWED'; c.aa.onVisibility({ main: true });
    assert.strictEqual(await c.aa.open('main'), false); assert.strictEqual(c.aa.last().ok, false);
    c.aa.teach(); c.front(20027); await run(5000); assert.strictEqual(c.aa.learned(), null, 'not BMW\'s own'); assert(c.aa.teaching());
    c.front(26000); await run(1000); c.front(26500); await run(5000); assert.strictEqual(c.aa.learned(), 26500, 'the one that stays'); assert.strictEqual(c.saved.visibleContext, 26500); assert(!c.aa.teaching());
    c.front(20000); assert.strictEqual(await c.aa.open('main'), true); assert.deepStrictEqual(c.screens, [26500]); assert.strictEqual(c.aa.last().by, 'number');
    const d = phone({ saved: c.saved }); assert.strictEqual(d.aa.learned(), 26500, 'known after a start');
    d.aa.teach(); await run(61000); assert(!d.aa.teaching(), 'nobody opened it');
    const e = phone(); e.aa.onVisibility({ main: true }); e.aa.onStreaming({ isVideoStreaming: true }); e.front(27000); await run(4500); assert.strictEqual(e.aa.learned(), 27000, 'its picture runs');
    e.front(28000); e.aa.onApp('com.google.AndroidAuto'); assert.strictEqual(e.aa.learned(), 28000, 'the name is surer');
});

// ---- the volume ----
test('the volume goes by steps of the main sink, never more than six wait', async () => {
    assert.strictEqual(mainSink({ listMainSinks: [{ sinkID: 3, name: 'Alarm' }, { sinkID: 7, name: 'MainSink\0' }] }), 7); assert.strictEqual(mainSink([{ sinkID: 3 }, { sinkID: 2 }]), 2); assert.strictEqual(mainSink({}), null);
    const calls = [], log = []; let bad = false;
    const v = createVolume({ call: (m, a) => { calls.push([m, a.sinkID, a.step]); return m === 'getListMainSinks' ? Promise.resolve({ listMainSinks: [{ sinkID: 7, name: 'MainSink' }] }) : bad ? Promise.reject(new Error('denied')) : Promise.resolve({ mainVolume: 12 }); }, setTimeout, clearTimeout, now: () => T, log: (l) => log.push(l) });
    for (let i = 0; i < 9; i++) v.step(1);
    await run(1000);
    assert.strictEqual(calls.filter((c) => c[0] === 'volumeStep').length, 6); assert.deepStrictEqual(calls[1], ['volumeStep', 7, 1]);
    assert(!calls.some((c) => /setVolume/i.test(c[0]))); assert(/\+6 steps/.test(log.join()));
    bad = true; v.step(-1); v.step(-1); await run(1000); assert.strictEqual(log.filter((l) => /denied/.test(l)).length, 1);
});

// ---- the touchpad ----
const at = (x, y, m) => ({ statusSystemModeFrontSide: m === undefined ? 3 : m, touchCoordinatesX1FrontSide: x, touchCoordinatesY1FrontSide: y, touchCoordinatesZ1FrontSide: x || y ? 1 : 2, touchCcoordinatesX2FrontSide: 0, touchCoordinatesY2FrontSide: 0 });
/* a finger from [x, y] to [x, y] in ms, then let go; 50 samples a second */
function stroke(feed, from, to, ms, stay) {
    const n = Math.max(1, Math.round(ms / 20));
    for (let i = 0; i <= n; i++) { feed(at(Math.round(from[0] + (to[0] - from[0]) * i / n), Math.round(from[1] + (to[1] - from[1]) * i / n))); T += 20; }
    if (!stay) { feed(at(0, 0)); T += 20; }
}
function padOf(sens) { const got = [], g = createGestures({ now: () => T, sens: () => (sens === undefined ? 50 : sens), goesOn: (d) => d === 'up' || d === 'down', did: (d, n) => got.push(d + (n === 1 ? '' : n)) }); return { got, g, stroke: (a, b, ms, s) => stroke(g.feed, a, b, ms, s), take: () => got.splice(0) }; }
test('swipes in four directions, a double tap, and what is neither', () => {
    const p = padOf();
    p.stroke([235, 150], [235, 270], 200); assert.deepStrictEqual(p.take(), ['up']);
    p.stroke([235, 270], [240, 150], 200); assert.deepStrictEqual(p.take(), ['down']);
    p.stroke([350, 200], [150, 220], 200); assert.deepStrictEqual(p.take(), ['left'], 'left: one track however long');
    p.stroke([100, 200], [450, 220], 300); assert.deepStrictEqual(p.take(), ['right']);
    p.stroke([235, 100], [235, 420], 500); assert.deepStrictEqual(p.take().length, 5, 'the volume goes on with the finger');
    p.stroke([235, 100], [235, 300], 300, true); p.stroke([235, 300], [235, 200], 200); { const q = p.take(); assert(q.indexOf('up-1') > 0 && q[0] === 'up', q.join()); }
    p.stroke([100, 100], [260, 260], 200); assert.deepStrictEqual(p.take(), [], 'across: nothing');
    p.stroke([235, 150], [235, 210], 200); assert.deepStrictEqual(p.take(), [], 'too short');
    p.stroke([235, 100], [235, 300], 3000); assert.deepStrictEqual(p.take(), [], 'too slow');
    T += 1000; p.stroke([200, 200], [204, 203], 80); T += 100; p.stroke([210, 205], [212, 205], 80); assert.deepStrictEqual(p.take(), ['double']);
    p.stroke([210, 205], [212, 205], 80); assert.deepStrictEqual(p.take(), [], 'a third tap alone'); T += 1000;
    p.stroke([200, 200], [200, 200], 80); T += 600; p.stroke([200, 200], [200, 200], 80); assert.deepStrictEqual(p.take(), [], 'too late'); T += 1000;
    p.stroke([100, 200], [100, 200], 80); T += 100; p.stroke([350, 200], [350, 200], 80); assert.deepStrictEqual(p.take(), [], 'two places'); T += 1000;
    p.stroke([200, 200], [200, 200], 600); T += 50; p.stroke([200, 200], [200, 200], 80); assert.deepStrictEqual(p.take(), [], 'a finger that rests'); T += 1000;
    const two = at(200, 100); two.touchCcoordinatesX2FrontSide = 300; two.touchCoordinatesY2FrontSide = 100; p.g.feed(two); T += 20; p.stroke([200, 100], [200, 300], 200); assert.deepStrictEqual(p.take(), [], 'two fingers');
    p.g.knob(); p.stroke([200, 100], [200, 300], 200); assert.deepStrictEqual(p.take(), [], 'the knob was just turned'); T += 1000;
    for (let y = 100; y < 300; y += 20) { p.g.feed(at(200, y, 1)); T += 20; } assert.deepStrictEqual(p.take(), [], 'not in touch mode');
    const low = padOf(10), high = padOf(80); low.stroke([235, 150], [235, 270], 200); high.stroke([235, 150], [235, 225], 200); assert.deepStrictEqual([low.take(), high.take()], [[], ['up']]);
    assert.deepStrictEqual([0, 50, 100, 'low', null].map(lengthFor), [160, 105, 50, 105, 105], 'the slider\'s ends, and a broken setting');
    p.stroke([235, 100], [235, 460], 300, true); for (let i = 0; i < 5; i++) { p.stroke([235, 460], [235, 200], 200, true); p.stroke([235, 200], [235, 460], 200, true); } assert(p.take().length <= 9, 'a finger that rubs: nine steps at most');
});
test('touch mode: asked for, again when BMW turns it off, left to another', async () => {
    const sent = [], m = createMode({ set: (v, a) => { sent.push([v, a]); return Promise.resolve(); }, flag() {}, setTimeout, now: () => T, log() {} });
    const echo = () => m.onControl({ aliveControlTouchZBEFrontSide: sent[sent.length - 1][1], controlTouchActiveFrontSide: 'TOUCH_AKTIV' });
    m.want(true); await run(100); echo(); m.onPad(at(0, 0, 3)); await run(60000); assert.strictEqual(sent.length, 1, 'on: not asked again'); assert(m.ours());
    m.onPad(at(0, 0, 1)); await run(1600); assert.strictEqual(sent.length, 2); echo(); await run(60000); const n = sent.length; assert(n < 14 && n > 5, 'less and less often: ' + n);
    m.onPad(at(0, 0, 3)); m.onControl({ aliveControlTouchZBEFrontSide: 12, controlTouchActiveFrontSide: 'TOUCH_AKTIV' }); const k = sent.length;
    assert(!m.ours(), 'BMW\'s letters'); await run(20000); assert.strictEqual(sent.length, k); m.onPad(at(0, 0, 1)); assert(m.ours()); await run(1600); assert.strictEqual(sent.length, k + 1, 'over: ours again');
    m.onPad(at(0, 0, 3)); m.want(false); await run(10); assert.strictEqual(sent[sent.length - 1][0], false); m.onPad(at(0, 0, 1)); const z = sent.length; await run(60000); assert.strictEqual(sent.length, z);
});

test('touch mode lost without a word: asked again when the car wakes and when Android Auto comes in front of a silent pad', async () => {
    const sent = [], log = [], m = createMode({ set: (v) => { sent.push(v); return Promise.resolve(); }, flag() {}, setTimeout, now: () => T, log: (l) => log.push(l) });
    m.woke(); await run(20000); assert.strictEqual(sent.length, 0, 'the gestures are off');
    m.want(true); await run(100); m.onPad(at(0, 0, 3)); await run(5000);
    m.woke(); await run(9900); assert.strictEqual(sent.length, 2); await run(200); assert.strictEqual(sent.length, 3, 'still silent: once more'); await run(60000); assert.strictEqual(sent.length, 3, 'no more by the clock');
    assert(log.indexOf('touch mode asked again: the car woke') >= 0);
    m.woke(); await run(500); m.onPad(at(0, 0, 3)); await run(20000); assert.strictEqual(sent.length, 4, 'it spoke: once is enough');
    m.silent(); assert.strictEqual(sent.length, 4, 'silent for 20 s only'); await run(20000); m.silent(); await run(10); assert.strictEqual(sent.length, 5); m.silent(); assert.strictEqual(sent.length, 5, 'not again at once');
    await run(40000); m.onPad(at(200, 200, 3)); m.woke(); m.silent(); assert.strictEqual(sent.length, 5, 'a finger is on it: it works');
    m.onPad(at(0, 0, 3)); m.want(false); await run(10); const k = sent.length; m.woke(); m.silent(); await run(60000); assert.strictEqual(sent.length, k, 'given back: nothing is asked');
});

// ---- the gate ----
test('the gate: our service, or the original\'s without OPTION; gone when nothing is wanted', async () => {
    const d = tmp(), own = d + '/own', original = d + '/orig'; let words = ['nav', 'opt+', 'tn700'];
    fs.mkdirSync(original);
    const g = createGate({ words: () => words, rest: () => false, setTimeout, log() {}, own, original });
    const real = Date.now; Date.now = () => T;
    g.start(); await run(300); assert.strictEqual(fs.readFileSync(original + '/gate', 'utf8'), 'nav tn700'); assert.strictEqual(g.service(), 'original'); assert(!g.hides('opt') && g.hides('nav'));
    fs.mkdirSync(own); await run(6000); assert.strictEqual(fs.readFileSync(own + '/gate', 'utf8'), 'nav opt+ tn700'); assert.strictEqual(g.service(), 'own'); assert(g.hides('opt'));
    words = []; await run(300); assert(!g.hides('opt')); Date.now = real;
});

// ---- the whole engine on a made-up car ----
async function car(sets, o) {
    o = o || {};
    const d = o.dir || tmp(), c = { dir: d, calls: [], log: [], h: {}, sets: [], front: 20000, values: {}, song: 1, pressed: [], keys: [] };
    spec.settings.forEach((s) => { c.values[s.key] = s.default; }); Object.assign(c.values, sets);
    if (!fs.existsSync(d + '/own')) fs.mkdirSync(d + '/own');
    const settings = { get: (k) => c.values[k], set: (k, v) => { c.values[k] = v; c.engine.changed(); } };
    const signals = {
        watch: (iface, inst, handlers) => { c.h[iface] = handlers; return Promise.resolve(o.without && o.without.indexOf(iface) >= 0 ? { error: 'not on this unit' } : { available: true, proxy: { iface, getValue: (f) => (o.sources ? Promise.resolve(o.sources[f]) : Promise.reject(new Error('timeout'))) } }); },
        proxy: (iface, inst) => Promise.resolve({ iface, inst, getValue: (f) => (f === 'currentItemMetadata' ? Promise.resolve([{ key: 'TITLE', value: c.song }]) : f === 'currentItemTime' ? Promise.resolve({ elapsed: 5000, total: 200000 }) : Promise.resolve(inst === 'AndroidAutoProjected' && !o.paused ? 'PLAY' : 'STOP')) }), on() {},
        set: (p, f, v) => { c.sets.push([f, v.controlTouchActiveFrontSide]); return Promise.resolve(); },
        call: (p, m, a) => {
            c.calls.push([m, a]);
            if (m === 'sendButtonEvent' && a.action === 'PRESS' && (p.inst === o.hears)) c.song++;
            if (m === 'selectSource') { c.h[IF.sources].activeSourceId(a.sourceId); return Promise.resolve({ result: 'OK' }); }
            if (m === 'getListMainSinks') return Promise.resolve({ listMainSinks: [{ sinkID: 1, name: 'MainSink' }] });
            if (m === 'requestGraphicalContext') c.show(a.context.visibleContext);
            if (m === 'requestProjectedUi') c.show(25000);
            return Promise.resolve({ errorCode: 'OK' });
        },
        loadConfig: () => ({ methods: { requestProjectedUi: { schema: SCHEMA }, selectSource: { schema: { t: 'Struct', e: [{ n: 'sourceId', t: 'String' }, { n: 'play', t: 'Boolean' }] } } } }),
    };
    c.show = (id) => { c.front = id; c.h[IF.hmc].currentGraphicalContext({ visibleContext: id, focusIndex: 0, listIndex: 0 }); };
    c.engine = createEngine({ settings, signals, log: { info: (l) => c.log.push(l), warn: (l) => c.log.push('WARN ' + l) }, dataDir: d, spec, serviceLog: d + '/svc.log', gateDirs: { own: d + '/own', original: d + '/none' } });
    // the service 1.1.0: reads what is asked for and says so in its log
    const svc = () => { ['skip', 'key'].forEach((f) => { let w; try { w = fs.readFileSync(d + '/own/' + f, 'utf8'); fs.unlinkSync(d + '/own/' + f); } catch (e) { return; }
        if (f === 'key') { c.keys.push(w); c.show(20033); return; } fs.appendFileSync(d + '/svc.log', Date.now() + ' skip: ' + (o.service === 'no' ? 'not pressed, the wheel\'s rocker is not known yet' : w + ' pressed for the app') + '\n'); if (o.service !== 'no') { c.pressed.push(w); if (!o.deaf) c.song++; } }); setTimeout(svc, 50); };
    if (o.service) setTimeout(svc, 50);
    const buttons = (k, v) => { const b = {}; for (let i = 1; i <= 8; i++) b['frontOperationButton' + i] = i === k ? v : 'KEINE_BETAETIGUNG'; c.h[IF.ccu].statusPushButtonsState(b); };
    c.hold = async (k, ms) => { buttons(k, 'TASTE_KURZ_GEDRUECKT'); await run(ms); buttons(0); await run(50); };
    c.tilt = async (dir, ms) => { const s = (x) => c.h[IF.ccu].statusRotaryEncoderState({ frontRotaryEncoderOperation: 5, frontRotaryEncoderPushButton: 'X', frontRotaryEncoderDeflection: x }); s('KEINE'); s(dir); await run(ms); s('KEINE'); await run(50); };
    c.pad = (v) => c.h[IF.pad].ZBETouchFrontSide(v);
    c.take = () => c.calls.splice(0).filter((x) => x[0] !== 'getListMainSinks' && x[0] !== 'getVolume').map((x) => (x[0] === 'requestProjectedUi' ? 'aa:' + x[1].appModule : x[0] === 'requestGraphicalContext' ? 'screen:' + x[1].context.visibleContext : x[0] === 'volumeStep' ? 'volume:' + x[1].step : x[0] === 'selectSource' ? 'source:' + x[1].sourceId + (x[1].play ? '' : '!') : x[1].action === 'PRESS' ? x[1].button : '')).filter(Boolean);
    c.gate = () => { try { return fs.readFileSync(d + '/own/gate', 'utf8'); } catch (e) { return ''; } };
    const ready = c.engine.connect(); await run(100); await ready; await run(400);
    c.h[IF.aa].entryButtonVisibility({ main: o.phone !== false, media: true }); c.pad(at(0, 0, 3)); c.show(20000); await run(400);
    c.take();
    return c;
}
test('the car slept: touch mode is asked for when it wakes, and a swipe works again', async () => {
    const c = await car({}), n = () => c.sets.filter((s) => s[1] === 'TOUCH_AKTIV').length, st = (x) => c.h['de.bmw.infrastructure.VehicleCondition'].VehicleCondition({ statusConditionVehicle: x }), k = n();
    await run(2000); st('FAHREN'); st('WOHNEN'); st('STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG'); await run(20000); assert.strictEqual(n(), k, 'the first value, and the way down: nothing');
    st('WOHNEN'); await run(100); assert.strictEqual(n(), k + 1); c.pad(at(0, 0, 3)); await run(11000); assert.strictEqual(n(), k + 1);
    st('FAHREN'); await run(100); assert.strictEqual(n(), k + 2, 'once more as the drive begins');
    c.pad(at(0, 0, 3)); await run(40000); c.h[IF.aa].isVideoStreaming(true); await run(50); assert.strictEqual(n(), k + 3, 'Android Auto in front of a silent pad');
});
test('NAV opens Android Auto, OPTION too when it is set so; the rest stays BMW\'s', async () => {
    const c = await car({ optionPress: 'aamusic', optionHold: 'tyres' });
    assert.strictEqual(c.gate(), 'nav opt+');
    await c.hold(6, 120); await run(4000); assert.deepStrictEqual(c.take(), ['aa:AndroidAuto']);
    await c.hold(3, 120); await run(4000); assert.deepStrictEqual(c.take(), ['aa:AndroidAutoMedia']);
    await c.hold(3, 800); await run(4000); assert.deepStrictEqual(c.take(), ['screen:20398'], 'OPTION held: the tyres, and no press');
    await c.hold(7, 120); await c.hold(4, 120); await c.hold(5, 3000); await c.hold(1, 100); await c.hold(2, 100); await run(3000); assert.deepStrictEqual(c.take(), [], 'the others');
    await c.tilt('NORD', 900); assert.deepStrictEqual(c.take(), []);
});
test('no phone: Mobile devices; "nothing": the button is BMW\'s again', async () => {
    const c = await car({}, { phone: false });
    assert.strictEqual(c.gate(), 'nav'); await c.hold(6, 120); await run(3000); assert.deepStrictEqual(c.take(), ['screen:20214']);
    c.values.aaNone = 'none'; c.engine.changed(); await run(400); assert.strictEqual(c.log.filter((l) => /^gate:/.test(l)).pop(), 'gate: off');
    await c.hold(6, 120); assert.deepStrictEqual(c.take(), []);
});
test('the second press of NAV in Android Auto is BMW\'s', async () => {
    const c = await car({ second: true });
    c.h[IF.hmc].currentActiveApplication({ currentActiveApplication: 'AndroidAuto' }); await c.hold(6, 120); await run(5000); assert.deepStrictEqual(c.take(), ['aa:AndroidAuto']); assert.strictEqual(c.engine.status().aaScreen, 25000);
    await c.hold(6, 120); assert.deepStrictEqual(c.take(), [], 'BMW\'s map'); c.show(20027); await c.hold(6, 120); assert.deepStrictEqual(c.take(), ['aa:AndroidAuto']);
});
test('gestures on the knob: volume, tracks, Android Auto; with both switches they stop', async () => {
    const c = await car({}, { hears: 'AndroidAutoProjected' }); const sw = async (a, b, ms) => { stroke(c.pad, a, b, ms); await run(1500); return c.take(); };
    assert.deepStrictEqual(c.sets[0], ['ccsControlTouchCCU', 'TOUCH_AKTIV']);
    assert.deepStrictEqual(await sw([235, 150], [235, 270], 160), ['volume:1']);
    assert.deepStrictEqual(await sw([235, 350], [235, 150], 160), ['volume:-1', 'volume:-1']);
    assert.deepStrictEqual(await sw([150, 200], [350, 200], 160), ['ITEM_NEXT']); assert.deepStrictEqual(await sw([350, 200], [150, 200], 160), ['ITEM_PREV']);
    stroke(c.pad, [200, 200], [200, 200], 60); T += 80; stroke(c.pad, [200, 200], [200, 200], 60); await run(3000); assert.deepStrictEqual(c.take(), ['aa:AndroidAuto']);
    assert.strictEqual(c.engine.status().gesture.g, 'double');
    await c.tilt('OST', 50); stroke(c.pad, [235, 150], [235, 270], 160); await run(50); assert.deepStrictEqual(c.take(), [], 'the knob was just tilted');
    c.values.padUp = 'none'; await run(1000); assert.deepStrictEqual(await sw([235, 150], [235, 270], 160), []);
    c.values.pad = false; c.engine.changed(); await run(100); assert.deepStrictEqual(c.sets[c.sets.length - 1], ['ccsControlTouchCCU', 'TOUCH_NICHT_AKTIV']); assert.deepStrictEqual(await sw([150, 200], [350, 200], 160), []);
    c.values.pad = true; c.engine.changed(); await run(100); c.values.enabled = false; c.engine.changed(); await run(400); assert.deepStrictEqual(c.sets[c.sets.length - 1], ['ccsControlTouchCCU', 'TOUCH_NICHT_AKTIV']);
    await c.hold(6, 120); assert.deepStrictEqual(c.take(), []);
});
const DOUBLE = async (c, ms) => { stroke(c.pad, [200, 200], [200, 200], 60); T += 80; stroke(c.pad, [200, 200], [200, 200], 60); await run(ms || 3000); return c.take(); };
const NEXT = async (c, ms) => { stroke(c.pad, [150, 200], [350, 200], 160); await run(ms || 9000); return c.take(); };
test('a track in Android Auto: the wheel\'s key by the service; what worked is kept', async () => {
    let c = await car({}, { service: 'yes' });
    assert.deepStrictEqual(await NEXT(c), []); assert.deepStrictEqual(c.pressed, ['next'], 'once'); assert(c.log.some((l) => /by wheel: sent to AndroidAutoProjected.*the song changed/.test(l)));
    assert.strictEqual(JSON.parse(fs.readFileSync(c.dir + '/tracks.json')).AndroidAutoProjected, 'wheel');
    stroke(c.pad, [350, 200], [150, 200], 160); await run(1500); assert.deepStrictEqual(c.pressed, ['next', 'prev']); assert.deepStrictEqual(c.take(), []);
    // quick ones one after the other, none twice
    for (let i = 0; i < 3; i++) { stroke(c.pad, [150, 200], [350, 200], 160); await run(300); } await run(5000); assert.strictEqual(c.pressed.length, 5); assert.deepStrictEqual(c.take(), []);
});
test('the wheel\'s key does nothing, or is not known: the player, then the phone over Bluetooth', async () => {
    let c = await car({}, { service: 'yes', deaf: true, hears: 'ExternalDeviceBtA' });
    assert.deepStrictEqual(await NEXT(c, 12000), ['ITEM_NEXT', 'ITEM_NEXT']); assert.deepStrictEqual(c.pressed, ['next']); assert.deepStrictEqual(await NEXT(c, 2000), ['ITEM_NEXT'], 'the phone at once'); assert.strictEqual(c.pressed.length, 1);
    c = await car({}, { service: 'no', hears: 'AndroidAutoProjected' }); assert.deepStrictEqual(await NEXT(c), ['ITEM_NEXT']); assert(c.log.some((l) => /by wheel: skip: not pressed, the wheel's rocker is not known yet/.test(l)));
    c = await car({}, { service: 'yes', deaf: true, paused: true }); assert.deepStrictEqual(await NEXT(c), [], 'nothing plays: one way only'); assert.deepStrictEqual(c.pressed, ['next']);
});
const SOURCES = { sources: [{ sourceId: 'aap1', instanceId: 'AndroidAutoProjected', playerType: 8 }, { sourceId: 'am', playerType: 0 }, { sourceId: 'fm', playerType: 'TUNER_FM' }, { sourceId: 'dab', playerType: 4 }], activeSourceId: 'aap1' };
test('a double tap: Android Auto, again: the radio, again: Android Auto and its sound', async () => {
    const c = await car({}, { sources: SOURCES, service: 'yes' }), pic = (x) => c.h[IF.aa].isVideoStreaming({ isVideoStreaming: x });
    c.h[IF.sources].sources(SOURCES.sources); c.h[IF.sources].activeSourceId({ activeSourceId: 'aap1' });
    assert.deepStrictEqual(await DOUBLE(c), ['aa:AndroidAuto']); pic(true);
    assert.deepStrictEqual(await DOUBLE(c), ['source:fm', 'screen:20032']); pic(false); assert.deepStrictEqual(c.keys, []);
    assert.deepStrictEqual(await DOUBLE(c), ['source:aap1', 'aa:AndroidAuto']); pic(true);
    // the station list chosen by hand since: that tuner is the one the next time
    c.h[IF.sources].activeSourceId('dab'); c.h[IF.sources].activeSourceId('aap1'); assert.deepStrictEqual(await DOUBLE(c), ['source:dab', 'screen:20032']); pic(false);
    c.h[IF.sources].activeSourceId('aap1'); c.values.aaAgain = 'none'; pic(true); assert.deepStrictEqual(await DOUBLE(c), ['aa:AndroidAuto']);
});
test('a car that lists no sources: BMW\'s media screen; refused: the button MEDIA', async () => {
    let c = await car({}, { service: 'yes' }); c.h[IF.aa].isVideoStreaming(true); assert.deepStrictEqual(await DOUBLE(c, 6000), ['screen:20032']); assert(c.log.some((l) => /the car lists none/.test(l)));
    c = await car({ optionPress: 'radio' }, { service: 'yes' }); c.h[IF.aa].isVideoStreaming(true); const show = c.show; c.show = (id) => { if (id !== 20032) show(id); }; await c.hold(3, 100); await run(6000); assert.deepStrictEqual(c.keys, ['media']);
});
test('a start after a crash with the gestures off gives the pad back to BMW', async () => {
    const d = tmp(); fs.writeFileSync(d + '/pad.on', '1'); const c = await car({ pad: false }, { dir: d }); assert.deepStrictEqual(c.sets.map((s) => s[1]), ['TOUCH_NICHT_AKTIV']); assert(!fs.existsSync(d + '/pad.on'));
});
test('the joystick held, a track on a button, MENU held 25 s puts all buttons back', async () => {
    const c = await car({ knobUp: 'aamaps', mediaPress: 'next', menuHold: 'home' });
    assert.strictEqual(c.gate(), 'nav media tn700');
    await c.tilt('NORD', 300); assert.deepStrictEqual(c.take(), []); await c.tilt('NORD', 900); await run(3000); assert.deepStrictEqual(c.take(), ['aa:AndroidAutoNavigation']);
    await c.hold(5, 100); await run(1500); assert.deepStrictEqual(c.take(), ['ITEM_NEXT']);
    await c.hold(1, 26000); assert.deepStrictEqual([c.values.navPress, c.values.knobUp, c.values.mediaPress, c.values.padUp], ['bmw', 'none', 'bmw', 'volup']);
});
test('a unit without Android Auto, the touchpad or the audio manager: no error, the rest works', async () => {
    const c = await car({ comPress: 'apps' }, { without: [IF.aa, IF.pad, IF.am] }); await c.hold(4, 100); await run(2000); assert.deepStrictEqual(c.take(), ['screen:20588']); await c.hold(6, 100); await run(100);
    assert(c.log.some((l) => /Android Auto refused/.test(l)));
});
test('the log page: newest first, the kit\'s noise left out', () => {
    const f = tmp() + '/l'; fs.writeFileSync(f, '2027-01-02T10:00:00.1Z INFO a\n2027-01-02T10:00:01.1Z INFO click X\n2027-01-02T10:00:02.1Z WARN ' + 'b'.repeat(150) + '\n');
    const r = applog.rows(f); assert.deepStrictEqual(r.map((x) => x.day || (x.more ? 'more' : x.time)), ['02.01 (UTC)', '10:00:02', 'more', '10:00:00']);
});
(async () => {
    for (const t of tests) { try { await t[1](); console.log('ok   ' + t[0]); } catch (e) { console.log('FAIL ' + t[0]); console.log(e.stack); process.exitCode = 1; } timers = []; }
})();
