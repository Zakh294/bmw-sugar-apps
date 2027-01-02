'use strict';
/*
 * touchpad.js - gestures on the touchpad on top of the iDrive knob: a swipe up, down, left, right, and a double tap. No car or kit
 * code: the tests feed it samples on a fake clock.
 *
 * ControllerElements.ZBETouchFrontSide (measured by Moonride / RideTube and shakhid): places come only in touch mode,
 * statusSystemModeFrontSide 3; X / Y 0..about 470, Y grows upwards, 0 / 0 or Z1 2 = no finger; about 50 samples a second.
 *
 * A swipe is told as soon as it is long enough (setting padSens), so the action does not wait for the finger to go. With an action that
 * goes on (the volume) each STEP more the same way is one more step, back again one step back: REPEAT_MAX at most for one finger.
 * Two fingers, a finger that rests, and a hand that turns, tilts or pushes the knob do nothing.
 *
 * Touch mode (createMode): BMW has it on only for its letter input, so it is asked for (FrontCCU.ccsControlTouchCCU), and again when BMW
 * turns it off: less and less often, every 10 s in the end. Somebody else asking for it (BMW's letters, DeX Drive) has the pad until the
 * mode ends: no gestures then, if the car tells us.
 * The knob can also lose the mode without a word: after the car had slept the pad said nothing any more and the mode still counted as on
 * (found and mended by shakhid in iDrive Buttons 0.4.1). So it is asked for again when the car wakes (woke()), and when Android Auto comes in
 * front and the pad was silent for SILENT_MS (silent(); not on BMW's screens: one of them may just be taking the pad for its letters).
 */
const MODE = 3, AXIS = 1.7, SWIPE_MS = 900, STEP = 42, REPEAT_MAX = 8;
const TAP_MS = 250, TAP_MOVE = 20, DOUBLE_MS = 380, DOUBLE_NEAR = 110, GAP_MS = 400, QUIET_MS = 500;
const WAITS = [1500, 1500, 1500, 3000, 5000, 10000], HELD_MS = 10000, SILENT_MS = 30000, WOKE_MS = 10000, SPEAKS_MS = 1000;

/** how long a swipe must be for a sensitivity of 0..100: 160 (about 15 mm) .. 50 (5 mm); 50 is 0.1.0's "medium" */
const lengthFor = (sens) => { const n = Number(sens); return Math.round(160 - 1.1 * (sens !== null && n >= 0 && n <= 100 ? n : 50)); };

/** the places of the fingers in one sample: [] = none, or no touch mode */
function fingers(v) {
    if (!v || v.statusSystemModeFrontSide !== MODE || (v.touchCoordinatesZ1FrontSide | 0) === 2) return [];
    const out = [], x1 = v.touchCoordinatesX1FrontSide | 0, y1 = v.touchCoordinatesY1FrontSide | 0;
    const x2 = (v.touchCcoordinatesX2FrontSide || v.touchCoordinatesX2FrontSide) | 0, y2 = v.touchCoordinatesY2FrontSide | 0;
    if (x1 || y1) out.push([x1, y1]);
    if (x2 || y2) out.push([x2, y2]);
    return out;
}

/** o: { now(), sens() -> 0..100, goesOn(gesture) -> does its action repeat as the finger goes on, did(gesture: 'up' | 'down' | 'left' | 'right' | 'double', n: 1 for the gesture, then +1 / -1) } */
function createGestures(o) {
    let g = null, tapAt = -Infinity, tapX = 0, tapY = 0, quiet = -Infinity;
    function lift() {
        const f = g;
        g = null;
        if (!f || f.dead || f.dir) return;
        if (f.at - f.t > TAP_MS || f.far > TAP_MOVE) { tapAt = -Infinity; return; }
        if (f.t - tapAt <= DOUBLE_MS && Math.hypot(f.x0 - tapX, f.y0 - tapY) <= DOUBLE_NEAR) { tapAt = -Infinity; o.did('double', 1); return; }
        tapAt = f.at; tapX = f.x0; tapY = f.y0;
    }
    return {
        feed(v) {
            const now = o.now(), p = fingers(v);
            if (g && now - g.at > GAP_MS) lift();                            // the samples stopped: the finger went
            if (!p.length) { lift(); return; }
            const x = p[0][0], y = p[0][1];
            if (!g) g = { t: now, at: now, x0: x, y0: y, far: 0, dir: null, done: 0, n: 0, dead: now < quiet };
            g.at = now;
            if (p.length > 1) g.dead = true;
            if (g.dead) return;
            const dx = x - g.x0, dy = y - g.y0, ax = Math.abs(dx), ay = Math.abs(dy);
            g.far = Math.max(g.far, Math.hypot(dx, dy));
            if (!g.dir) {
                if (now - g.t > SWIPE_MS) { g.dead = true; return; }
                const need = lengthFor(o.sens());
                if (Math.max(ax, ay) < need || Math.max(ax, ay) < AXIS * Math.min(ax, ay)) return;
                g.dir = ax > ay ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'up' : 'down';
                g.from = ax > ay ? ax : ay;
                tapAt = -Infinity;
                o.did(g.dir, 1);
                return;
            }
            if (!o.goesOn(g.dir)) return;
            const along = { right: dx, left: -dx, up: dy, down: -dy }[g.dir], want = Math.trunc((along - g.from) / STEP);
            while (g.done !== want && g.n < REPEAT_MAX) { const d = want > g.done ? 1 : -1; g.done += d; g.n++; o.did(g.dir, d); }
        },
        /** the knob was turned, tilted or pushed: the hand on it is no gesture, and a moment after it neither */
        knob() { quiet = o.now() + QUIET_MS; tapAt = -Infinity; if (g) g.dead = true; },
        stop() { g = null; tapAt = -Infinity; },
    };
}

/** o: { set(on, alive) -> Promise, flag(on): remembered in a file, so that a start after a crash turns the mode off, setTimeout, now(), log(line) } */
function createMode(o) {
    let on = false, mode = null, modeAt = 0, alive = 0, waits = 0, round = 0, waiting = false, other = false, otherAt = 0, told = '', line = Promise.resolve();
    let heardAt = -Infinity, askedAt = -Infinity, wakes = 0;        // heardAt: the pad's last word in touch mode
    const mine = [];
    const say = (s) => { if (s !== told) { told = s; o.log(s); } };
    function write(v) {
        alive = (alive + 1) % 15;
        const a = alive;
        mine.push(a + (v ? '+' : '-'));
        if (mine.length > 6) mine.shift();
        if (v) { o.flag(true); askedAt = o.now(); }
        line = line.then(() => o.set(v, a)).then(() => { say('touch mode ' + (v ? 'asked' : 'given back')); if (!v && !on) o.flag(false); }, (e) => say('touch mode failed: ' + String(e && e.message || e).slice(0, 80)));
        return line;
    }
    function retry() {
        if (!on || waiting || other) return;
        waiting = true;
        const r = ++round;
        o.setTimeout(() => {
            if (r !== round) return;
            waiting = false;
            if (!on || other || mode === MODE) return;
            write(true); retry();
        }, WAITS[Math.min(waits++, WAITS.length - 1)]);
    }
    /** on as far as we know, but the pad may have lost it. While it speaks it works */
    function renew(why) {
        if (!on || other || o.now() - heardAt < SPEAKS_MS) return;
        o.log('touch mode asked again: ' + why); told = '';
        waits = 0; round++; waiting = false;
        write(true); retry();
    }
    return {
        /** the setting: on or off */
        want(v) {
            if (v === on) return line;
            on = v; round++; waiting = false; waits = 0; other = false;
            const p = write(v);
            if (v) retry();
            return p;
        },
        /** a start after one that ended badly: the mode may still be on */
        off: () => write(false),
        /** may a gesture count now? */
        ours: () => on && !other,
        mode: () => mode,
        /** every sample of the pad has the mode in it */
        onPad(v) {
            const m = v && v.statusSystemModeFrontSide;
            if (m === MODE) heardAt = o.now();
            if (m === undefined || m === null || m === mode) return;
            if (mode === MODE && o.now() - modeAt > HELD_MS) waits = 0;
            mode = m; modeAt = o.now();
            if (m === MODE) { say('touch mode on'); return; }
            other = false;
            if (on) { say('touch mode ended: ' + m); retry(); }
        },
        /** FrontCCU.ccsControlTouchCCU as the car tells it: who asked last? */
        onControl(v) {
            if (!on || !v || typeof v !== 'object' || v.controlTouchActiveFrontSide === undefined) return;
            const a = /NICHT|INAKTIV|^0$/.test(String(v.controlTouchActiveFrontSide)) ? '-' : '+';
            if (mine.indexOf((v.aliveControlTouchZBEFrontSide | 0) + a) >= 0) return;
            if (a === '+' && !other) { other = true; otherAt = o.now(); say('the pad is taken by another (letters or DeX)'); }
            if (a === '-' && other) { other = false; say('the pad is free again'); waits = 0; retry(); }
        },
        /** the car woke: at once, and once more WOKE_MS later if the pad has said nothing since (the knob may start later than we do) */
        woke() {
            const at = o.now(), n = ++wakes;
            renew('the car woke');
            o.setTimeout(() => { if (n === wakes && heardAt < at) renew('the car woke'); }, WOKE_MS);
        },
        /** Android Auto came in front */
        silent() {
            const ms = o.now() - Math.max(heardAt, askedAt);
            if (mode === MODE && ms > SILENT_MS) renew('the pad was silent for ' + Math.round(ms / 1000) + ' s');
        },
        /** another screen in front: BMW may have given the pad back */
        again() { if (other && o.now() - otherAt > 3000) other = false; if (on && !other && mode !== null && mode !== MODE) { waits = 0; round++; waiting = false; retry(); } },
    };
}

module.exports = { lengthFor, createGestures, createMode, fingers, STEP, REPEAT_MAX, WAITS };
