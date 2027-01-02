'use strict';
/*
 * keys.js - a button pressed or held, the joystick held. No car or kit code: the tests run it on a fake clock.
 *
 * FrontCCU.statusPushButtonsState, frontOperationButton1..8: 1 MENU, 2 BACK (Vizualyse/idrive7), 4 COM, 5 MEDIA, 6 NAV, 7 MAP
 * (shakhid's NAV Probe), 8 is never filled. OPTION is the one left: 3. The car says TASTE_KURZ_GEDRUECKT while a button is down,
 * TASTE_LANG_GEDRUECKT after 2 s, KEINE_BETAETIGUNG when it is let go; touched without a press it says something else (not a press).
 *
 * A press counts when the button is let go: earlier than its hold's time if it has a hold, else within pressMs (longer = BMW's own).
 * A hold counts once its time is over, the button still down. Each button goes down alone: another one ends what was there.
 * The joystick (statusRotaryEncoderState, repeated with every turn): only a change of the tilt counts.
 * MENU held RESET_MS: reset(), the way out of settings that leave the screen unusable.
 */
const KEYS = { frontOperationButton1: 'menu', frontOperationButton2: 'back', frontOperationButton3: 'option', frontOperationButton4: 'com', frontOperationButton5: 'media', frontOperationButton6: 'nav', frontOperationButton7: 'map' };
const TILTS = { NORD: 'up', OST: 'right', SUED: 'down', WEST: 'left' };
const DOWN = ['TASTE_KURZ_GEDRUECKT', 'TASTE_LANG_GEDRUECKT'];
const RESET_MS = 25000;

/**
 * o: { press(key) -> the action of a press or null, hold(key) -> of a hold or null, pressMs(key), holdMs(tilt), act(action, { key, held, released: Promise (a hold) }),
 *      any(): the driver pressed, turned or tilted something, tiltEnd(): a hold of the joystick that did its action was let go, reset(), setTimeout, clearTimeout, now(), log(line) }
 */
function createKeys(o) {
    const was = {};
    let cur = null, resetTimer = null, tilt = null, turn = null, push = null;
    function end(how) {
        const c = cur;
        cur = null;
        if (!c) return;
        if (c.timer) o.clearTimeout(c.timer);
        if (c.release) c.release();
        if (how !== 'up' || c.dead) return;
        if (c.fired) { if (c.tilt) o.tiltEnd(c.fired); return; }
        if (c.press && o.now() - c.at < (c.hold ? o.holdMs(false) : c.pressMs)) o.act(c.press, { key: c.key, held: false });
    }
    function down(key, isTilt) {
        end('other');
        o.any();
        const c = cur = { key, tilt: isTilt, at: o.now(), press: isTilt ? null : o.press(key), hold: o.hold(key), pressMs: isTilt ? 0 : o.pressMs(key), fired: null, timer: null, release: null };
        if (!c.hold) return;
        c.timer = o.setTimeout(() => {
            c.timer = null;
            if (cur !== c) return;
            c.fired = c.hold;
            o.act(c.hold, { key, held: true, released: new Promise((res) => { c.release = res; }) });
        }, o.holdMs(isTilt));
    }
    return {
        onButtons(v) {
            if (!v || typeof v !== 'object') return;
            Object.keys(v).forEach((b) => {
                if (!/^frontOperationButton\d+$/.test(b)) return;
                const is = DOWN.indexOf(v[b]) >= 0;
                if (is === !!was[b]) return;
                was[b] = is;
                const key = KEYS[b] || b;
                if (o.seen) o.seen(key, is);
                if (key === 'menu') {
                    if (resetTimer) { o.clearTimeout(resetTimer); resetTimer = null; }
                    if (is) resetTimer = o.setTimeout(() => { resetTimer = null; o.reset(); }, RESET_MS);
                }
                if (is) down(key, false); else if (cur && cur.key === key) end('up');
            });
        },
        onKnob(v) {
            if (!v || typeof v !== 'object') return;
            const d = TILTS[String(v.frontRotaryEncoderDeflection).split('_')[0]] || null, t = v.frontRotaryEncoderOperation, p = v.frontRotaryEncoderPushButton;
            const moved = (turn !== null && t !== turn) || (push !== null && p !== push);
            turn = t === undefined ? null : t; push = p === undefined ? null : p;
            if (d !== tilt) {
                const before = tilt;
                tilt = d;
                if (before && cur && cur.key === before) end('up');
                if (d) down(d, true);
            } else if (moved) o.any();
        },
        /** nothing more comes of what is down now */
        stop() { if (cur) { cur.dead = true; end('other'); } },
    };
}

module.exports = { createKeys, KEYS, TILTS, DOWN, RESET_MS };
