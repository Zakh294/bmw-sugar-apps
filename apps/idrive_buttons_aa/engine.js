'use strict';
/*
 * engine.js - wires the parts that decide (keys.js, touchpad.js, aa.js, screens.js, tracks.js, volume.js, gate.js) to the car. main.js
 * subscribes to the signals and hands over what arrives.
 */
const fs = require('fs');
const path = require('path');
const A = require('./actions');
const { createAa, describe } = require('./aa');
const { createKeys } = require('./keys');
const { createScreens } = require('./screens');
const { createTracks } = require('./tracks');
const { createRadio } = require('./radio');
const svclog = require('./svclog');
const { createVolume } = require('./volume');
const { createGate } = require('./gate');
const { createGestures, createMode } = require('./touchpad');
const { watchState } = require('./vehiclestate');

const IF = {
    ccu: 'de.bmw.infotainment.controlelements.FrontCCU', pad: 'de.bmw.infotainment.ControllerElements',
    hmi: 'de.bmw.infotainment.hmi.hmicontrol.HMIControl', hmc: 'de.bmw.infotainment.hmi.hmicontext.HMIContext',
    aa: 'de.bmw.infotainment.sdi.aap.androidautoprojectedmanager.AndroidAutoProjectedManager',
    am: 'org.genivi.am.commandinterface.CommandControl',
    sources: 'de.bmw.infotainment.entertainment.mediasource.MediaSource', player: 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer',
};
// the settings of a press, of a hold, of the joystick, of a gesture
const PRESS = { nav: 'navPress', map: 'mapPress', com: 'comPress', media: 'mediaPress', option: 'optionPress' };
const HOLD = { nav: 'navHold', map: 'mapHold', com: 'comHold', media: 'mediaHold', option: 'optionHold', menu: 'menuHold',
    up: 'knobUp', down: 'knobDown', left: 'knobLeft', right: 'knobRight' };
const PAD = { up: 'padUp', down: 'padDown', left: 'padLeft', right: 'padRight', double: 'padDouble' };
const ROWS = Object.keys(PRESS).map((k) => PRESS[k]).concat(Object.keys(HOLD).map((k) => HOLD[k]), ['second']);
const GATE = { nav: 'nav', map: 'map', com: 'com', media: 'media', option: 'opt' }, TILT = { up: 'tn', right: 'te', down: 'ts', left: 'tw' };
const PRESS_MS = 700, SKIP_WAIT_MS = 900, SKIP_LOOK_MS = 100, SKIP_OFF_MS = 600000, HIDDEN_MS = 2000, CHECK_MS = 600, MEDIA_CHECK_MS = 900, TILT_CHECK_MS = 500, LOG_KEYS = 40;

/** o: { settings, signals, log: { info, warn }, dataDir, spec, gateDirs (the tests' own) } */
function createEngine(o) {
    const { settings, signals, log } = o;
    const on = () => settings.get('enabled') !== false;
    const say = (line) => log.info(line);
    const file = (n) => path.join(o.dataDir || '.', n);
    const load = (n) => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch (e) { return null; } };
    const save = (n, v) => { try { fs.writeFileSync(file(n + '.tmp'), JSON.stringify(v)); fs.renameSync(file(n + '.tmp'), file(n)); } catch (e) { /* read-only: read again after the next start */ } };
    const clock = () => { const h = process.hrtime(); return h[0] * 1000 + h[1] / 1e6; };
    const links = {};
    const call = (k, method, args, ms) => (links[k] && links[k].proxy && typeof signals.call === 'function' ? signals.call(links[k].proxy, method, args, ms || 3000) : Promise.reject(new Error('no connection: ' + k)));
    let front = null, turn = 0, keysLogged = 0;
    const frontId = () => (front && front.visibleContext !== undefined ? Number(front.visibleContext) : null);

    /* ---------- what an action does ---------- */
    const screens = createScreens({
        screens: A.SCREENS, saved: load('screens.json'), save: (v) => save('screens.json', v), setTimeout,
        wanted: () => (on() ? wanted() : []), read: () => Promise.resolve(front),
        ask: (c) => call('hmi', 'requestGraphicalContext', { initiator: 'SPEECH', context: c }),
    });
    const schema = () => { try { return signals.loadConfig(IF.aa).methods.requestProjectedUi.schema || null; } catch (e) { return null; } };
    const none = () => settings.get('aaNone');
    const aa = createAa({
        schema, request: (args) => call('aa', 'requestProjectedUi', args, 4000),
        screen: (c) => call('hmi', 'requestGraphicalContext', { initiator: 'SPEECH', context: c }),
        none: () => (A.isScreen(none()) ? showScreen(none()) : null),
        bmw: Object.keys(A.SCREENS).map((k) => A.SCREENS[k].visibleContext), saved: load('aa-screen.json'), save: (c) => save('aa-screen.json', c), setTimeout, now: clock, log: say,
    });
    const players = {};
    const player = (inst) => {
        if (!players[inst]) {
            players[inst] = Promise.resolve().then(() => signals.proxy(IF.player, inst)).then((p) => ({ call: (m, a) => signals.call(p, m, a, 3000), get: (f, ms) => p.getValue(f, ms), on: (f, fn) => signals.on(p, f, fn, log) }));
            players[inst].catch(() => { delete players[inst]; });
        }
        return players[inst];
    };
    /* the wheel's track key pressed in the HMI by our service, which says in its log whether it did. Silent (1.0.0): not tried again for a while */
    let silent = 0;
    async function wheel(dir) {
        if (gate.service() !== 'own') return 'no iDrive Buttons AA service';
        if (silent && clock() < silent) return 'the service does not know it';
        const t0 = Date.now() - 20;
        if (!gate.ask('skip', dir)) return 'not written';
        for (let ms = 0; ms < SKIP_WAIT_MS; ms += SKIP_LOOK_MS) {
            await new Promise((r) => setTimeout(r, SKIP_LOOK_MS));
            const a = svclog.answer(t0, 'skip: ', o.serviceLog);
            if (a) return / pressed for the app/.test(a) ? null : a;
        }
        silent = clock() + SKIP_OFF_MS;
        return 'no answer from the service';
    }
    const radio = createRadio({
        schema: () => { try { return signals.loadConfig(IF.sources).methods.selectSource.schema || null; } catch (e) { return null; } },
        select: (args) => call('sources', 'selectSource', args, 4000), read: (f) => (links.sources && links.sources.proxy ? links.sources.proxy.getValue(f, 1500) : Promise.reject(new Error('no connection'))),
        show: () => mediaScreen(), saved: load('radio.json'), save: (v) => save('radio.json', v), setTimeout, log: say,
    });
    const tracks = createTracks({
        watch: (h) => link('sources', '1', { sources: (v) => { h.sources(v); radio.onSources(v); }, activeSourceId: (v) => { h.activeSourceId(v); radio.onActive(v); } })
            .then(() => { say('selectSource takes: ' + radio.takes()); setTimeout(() => { if (links.sources && !links.sources.available) say('sources: the car offers none yet'); }, 10000); }),
        player, setTimeout, clearTimeout, log: (l) => say('track: ' + l), wheel, saved: load('tracks.json'), save: (v) => save('tracks.json', v),
    });
    let am = null;                                       // connected when the first step is asked for, or a gesture is set to it
    const audio = () => {
        if (!am) { am = Promise.resolve().then(() => signals.proxy(IF.am, '1')); am.catch((e) => { am = null; log.warn('audio manager: ' + (e && e.message || e)); }); }
        return am;
    };
    const volume = createVolume({ call: (m, a) => audio().then((p) => signals.call(p, m, a, 2000)), setTimeout, clearTimeout, now: clock, log: say });
    function refusedBy(r) { const c = r && typeof r === 'object' ? r.errorCode : undefined; return c !== undefined && ['OK', 'E_OK', 0].indexOf(c) < 0 ? c : null; }
    function showScreen(name) {
        return screens.show(name).then((r) => { const c = refusedBy(r); if (c) throw new Error(c); }).catch((e) => log.warn('screen ' + name + ' failed: ' + (e && e.message || e)));
    }
    /* the car's own screen for the same button may come over ours: looked at once, asked again once, unless the driver went on */
    function check(name, ms) {
        const mine = turn;
        setTimeout(() => { if (mine === turn && frontId() !== null && frontId() !== A.SCREENS[name].visibleContext) { say('screen ' + name + ' asked again'); showScreen(name); } }, ms);
    }
    /* BMW's media screen: by its number; still not there, or refused: the button MEDIA, pressed by the service */
    function mediaScreen() {
        const mine = turn, there = () => frontId() === A.SCREENS.media.visibleContext || aa.shown() === false && frontId() !== was, was = frontId();
        const key = () => { if (mine === turn && !there() && gate.ask('key', 'media')) say('media screen: the button MEDIA pressed'); };
        return screens.show('media').then((r) => { const c = refusedBy(r); if (c) throw new Error(c); setTimeout(key, MEDIA_CHECK_MS); }, (e) => { throw e; }).catch((e) => { log.warn('media screen: ' + (e && e.message || e)); key(); });
    }
    function act(a, how) {
        if (!on() || !A.isOurs(a)) return Promise.resolve();
        if (!A.isVolume(a) || how.n === 1) say((how.gesture ? 'gesture ' + how.gesture : (how.held ? 'hold ' : 'press ') + how.key) + ': ' + a);
        if (A.isVolume(a)) return volume.step(A.VOLUME[a] * (how.n || 1));
        if (A.isTrack(a)) { tracks.start(); return tracks.play(A.TRACKS[a], how.held && settings.get('windHold') === true ? how.released : undefined); }
        if (a === 'radio') { tracks.start(); return radio.open(); }
        if (A.isAa(a)) { if (how.gesture) radio.back(); return aa.open(A.AA[a]); }
        check(a, CHECK_MS);
        return showScreen(a);
    }

    /* ---------- buttons and the joystick ---------- */
    const ours = (v) => (A.isOurs(v) ? v : null);
    const hold = (key) => (HOLD[key] ? ours(settings.get(HOLD[key])) : null);
    const press = (key) => (PRESS[key] ? ours(settings.get(PRESS[key])) : null);
    // "the second press opens BMW's": NAV and MAP while Android Auto is in front are BMW's own
    const passes = (key) => settings.get('second') === true && (key === 'nav' || key === 'map') && A.isAa(press(key)) && aa.shown() === true;
    const ms = (k, d) => Number(settings.get(k)) || d;
    const any = () => { turn++; aa.cancel(); };
    const keys = createKeys({
        press: (key) => (on() && !passes(key) ? press(key) : null), hold: (key) => (on() ? hold(key) : null),
        pressMs: (key) => (GATE[key] && gate.hides(GATE[key]) ? HIDDEN_MS : PRESS_MS), holdMs: (tilt) => (tilt ? ms('knobMs', 700) : ms('holdMs', 400)),
        act, any,
        tiltEnd: (a) => {
            // without the service BMW acts on a tilt when it is let go
            if (A.isScreen(a)) check(a, TILT_CHECK_MS);
            else if (A.isAa(a)) { const mine = turn; setTimeout(() => { if (mine === turn && aa.shown() === false) aa.open(A.AA[a]); }, TILT_CHECK_MS); }
        },
        // the first buttons after a start, by name and number: tells in the log whether OPTION is the one we think
        seen: (key, down) => { if (down && keysLogged < LOG_KEYS) { keysLogged++; say('button ' + key + ' down'); } },
        reset: () => { say('MENU held 25 s'); reset(); }, setTimeout, clearTimeout, now: clock, log: say,
    });
    const hidden = (key) => {
        const p = press(key);
        if (!p || passes(key)) return false;
        return !A.isAa(p) || aa.connected() !== false || A.isScreen(none());      // no phone and nothing to open instead: the button stays BMW's
    };
    const words = () => (!on() ? [] : Object.keys(GATE).filter(hidden).map((k) => GATE[k] + (hold(k) ? '+' : ''))
        .concat(Object.keys(TILT).filter(hold).map((k) => TILT[k] + ms('knobMs', 700))));
    const gate = createGate(Object.assign({ words, rest: () => !on() || (!Object.keys(GATE).some(press) && !Object.keys(TILT).some(hold)), setTimeout, log: say }, o.gateDirs));

    /* ---------- the touchpad ---------- */
    let padSeen = null, lastGesture = null, started = false;
    const padOn = () => on() && settings.get('pad') !== false;
    const gestures = createGestures({
        now: clock, sens: () => settings.get('padSens'), goesOn: (g) => A.isVolume(settings.get(PAD[g])),
        did(g, n) {
            if (n === 1) { lastGesture = { g, at: Date.now() }; listeners.forEach((fn) => fn(lastGesture)); }
            let a = ours(settings.get(PAD[g]));
            if (!a) return;
            // the same gesture again, with Android Auto in front
            if (A.isAa(a) && aa.shown() === true) a = ours(settings.get('aaAgain')) || a;
            if (!A.isVolume(a)) any();
            act(a, { gesture: g, n });
        },
    });
    const FLAG = file('pad.on');
    const mode = createMode({
        set: (v, alive) => (links.ccu && links.ccu.proxy ? signals.set(links.ccu.proxy, 'ccsControlTouchCCU', { aliveControlTouchZBEFrontSide: alive, controlTouchActiveFrontSide: v ? 'TOUCH_AKTIV' : 'TOUCH_NICHT_AKTIV', controlIcon: 15 }) : Promise.reject(new Error('no connection: ccu'))),
        flag: (v) => { try { if (v) { if (!fs.existsSync(FLAG)) fs.writeFileSync(FLAG, '1'); } else fs.unlinkSync(FLAG); } catch (e) { /* none */ } },
        setTimeout, now: clock, log: say,
    });
    const listeners = [];
    const padUpdate = () => {
        if (!started) return;
        mode.want(padOn());
        if (!padOn()) gestures.stop(); else if (Object.keys(PAD).some((g) => A.isVolume(settings.get(PAD[g])))) audio().catch(() => {});
    };

    const wanted = () => ROWS.concat(Object.keys(PAD).map((k) => PAD[k]), ['aaNone', 'aaAgain']).map((k) => settings.get(k)).map((v) => (v === 'radio' ? 'media' : v)).filter((v) => v === 'media' || A.isScreen(v));
    function changed() {
        if (!on()) keys.stop();
        screens.watch();
        if (!started) return;
        gate.start(); padUpdate();
        if (on() && ROWS.concat(Object.keys(PAD).map((k) => PAD[k]), ['aaAgain']).some((k) => A.isTrack(settings.get(k)) || settings.get(k) === 'radio')) tracks.start();
    }
    /* every button and the joystick back to BMW's own; the touchpad and the rest stay */
    function reset() {
        keys.stop();
        (o.spec.settings || []).filter((s) => ROWS.indexOf(s.key) >= 0).forEach((s) => {
            const v = s.type === 'bool' ? false : s.options.some((x) => x[0] === 'bmw') ? 'bmw' : 'none';
            if (settings.get(s.key) !== v) settings.set(s.key, v);
        });
        say("buttons reset to BMW's own");
    }
    const safe = (name, fn) => (v) => { try { fn(v); } catch (e) { log.warn(name + ': ' + (e && e.message || e)); } };
    const link = (k, inst, handlers) => signals.watch(IF[k], inst, handlers, log).then((s) => { links[k] = s; if (s && s.error) log.warn(k + ': ' + s.error); return s; });
    const connect = () => Promise.resolve()
        // one at a time: the binding takes its set-ups in turn
        .then(() => link('ccu', '1', {
            statusPushButtonsState: safe('buttons', (v) => keys.onButtons(v)),
            statusRotaryEncoderState: safe('knob', (() => { let was = null; return (v) => { const n = v && [v.frontRotaryEncoderOperation, v.frontRotaryEncoderPushButton, v.frontRotaryEncoderDeflection].join(' '); if (was !== null && n !== was) gestures.knob(); was = n; keys.onKnob(v); }; })()),
            ccsControlTouchCCU: safe('touch control', (v) => mode.onControl(v)),
        }))
        .then(() => link('hmi', 'HMI_CID', {}))
        .then(() => link('hmc', 'HMI_CID', {
            currentGraphicalContext: safe('front', (v) => { const was = frontId(); front = v; aa.onFront(v); if (was !== frontId()) { mode.again(); if (aa.shown() === true) mode.silent(); } }),
            currentActiveApplication: safe('application', (v) => aa.onApp(v)),
        }))
        .then(() => link('aa', 'AndroidAutoProjectedManagerInst1', { entryButtonVisibility: safe('aa', (v) => aa.onVisibility(v)), isVideoStreaming: safe('aa', (v) => { const was = aa.shown(); aa.onStreaming(v); if (was !== true && aa.shown() === true) mode.silent(); }) }))
        .then(() => say('Android Auto request takes: ' + (schema() ? describe(schema()) : 'not described on this unit')))
        .then(() => link('pad', '1', { ZBETouchFrontSide: safe('pad', (v) => { if (padSeen === null && v) { padSeen = true; say('touchpad answers, mode ' + v.statusSystemModeFrontSide); } mode.onPad(v); if (padOn() && mode.ours()) gestures.feed(v); }) }))
        // someone is in the car again (5), or the drive begins (8): each time the knob may have started anew
        .then(() => { let was; return watchState(signals, log, (n) => { const w = was; was = n; if (w !== undefined && (w < 5 && n >= 5 || w < 8 && n >= 8)) mode.woke(); }); })
        .then(() => { started = true; if (!padOn() && fs.existsSync(FLAG)) mode.off(); changed(); })
        .then(() => setTimeout(() => { if (gate.rival()) log.warn('the original iDrive Buttons (or Auto Drive Mode X) runs too: remove it'); }, 5000))
        .catch((e) => log.warn('start: ' + (e && e.stack || e)));
    return {
        connect, changed, reset, keys,
        /** the app is closed by the car: the pad goes back to BMW */
        stop: () => (padOn() && started ? mode.want(false) : Promise.resolve()),
        teach: () => aa.teach(),
        /** the Settings page's test, without a button */
        openAa() { any(); say('Android Auto asked from the page'); return aa.open('main'); },
        onGesture(fn) { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; },
        status: () => ({ on: on(), phone: aa.connected(), aaScreen: aa.learned(), aaLast: aa.last(), teaching: aa.teaching(), service: gate.service(), rival: gate.rival(), pad: padOn(), padMode: mode.mode(), padOurs: mode.ours(), padSeen: !!padSeen, gesture: lastGesture }),
    };
}

module.exports = { createEngine, IF, PRESS, HOLD, PAD, ROWS };
