'use strict';
/*
 * gate.js - tells the service (the library sugar-buttongate in the car's HMI, native/idrive_buttons_aa) which buttons this app wants to
 * itself: a file touched every TICK_MS while one is wanted. Its words: "nav", "map", "com", "media", "opt" (a short press does not reach
 * the HMI, so BMW's screen does not flash first; held 2 s it does), with "+" held too (the app has an action for the hold); "tn700" (te,
 * ts, tw): the joystick tilted and held that many ms is the app's. Nothing wanted, the app gone or hung: the file is old within 0.6 s and
 * the HMI gets every button again. Written after shakhid's gate.js (shakhid/idrive7-apps, MIT).
 *
 * Without our service but with the original's (nav-buttongate): its file, without "opt", which it does not know.
 */
const fs = require('fs');
const path = require('path');
const OWN = '/run/sugar-buttongate', ORIGINAL = '/run/nav-buttongate', TICK_MS = 200, FRESH_MS = 1500;

/** writable by either app, whichever made it. Never O_CREAT on another's file (a sticky folder) */
function writeGate(file, text) {
    let fd = null;
    try { fd = fs.openSync(file, 'r+'); } catch (e) {
        fs.writeFileSync(file, text);
        try { fs.chmodSync(file, 0o666); } catch (e2) { /* as it is */ }
        return;
    }
    try { fs.ftruncateSync(fd, 0); fs.writeSync(fd, text, 0); } finally { fs.closeSync(fd); }
}
const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch (e) { return false; } };

/** o: { words() -> e.g. ['nav', 'opt+'], rest() -> true: no words can come until a setting changes, setTimeout, log(line), own, original (the tests' folders) } */
function createGate(o) {
    const own = o.own || OWN, original = o.original || ORIGINAL;
    let text = null, said = '', failed = '', timer = null, kind = '', lookAt = 0;
    function look() {
        if (kind === 'own' || Date.now() < lookAt) return;
        lookAt = Date.now() + 5000;
        const k = isDir(own) ? 'own' : isDir(original) ? 'original' : '';
        if (k !== kind) { kind = k; text = null; o.log('button service: ' + (k || 'none')); }
    }
    const file = () => path.join(kind === 'own' ? own : original, 'gate');
    function put(now) {
        // another app may have written the file since, or made it (its time cannot be set then): written again
        if (now === text) { try { const t = new Date(); if (fs.readFileSync(file(), 'utf8') === now) { fs.utimesSync(file(), t, t); return; } } catch (e) { /* written below */ } }
        writeGate(file(), now);
    }
    function tick() {
        timer = null;
        look();
        let w = [];
        try { w = o.words() || []; } catch (e) { w = []; }
        if (kind !== 'own') w = w.filter((x) => !/^opt/.test(x));
        const now = kind ? w.join(' ') : '';
        if (now !== said) { said = now; o.log('gate: ' + (now || 'off')); }
        try { if (now) put(now); text = now || null; failed = ''; } catch (e) {
            const why = String(e && (e.code || e.message) || e);
            if (failed !== why) o.log('gate: cannot write ' + file() + ': ' + why);
            failed = why; text = null;
        }
        if (!now && o.rest()) return;
        timer = o.setTimeout(tick, TICK_MS);
        if (timer && timer.unref) timer.unref();
    }
    return {
        start() { if (!timer) tick(); },
        /** is this button hidden from the HMI now */
        hides: (word) => !!text && text.split(' ').some((w) => w.replace('+', '') === word),
        /** 'own', 'original' (OPTION is not hidden then), '' = no service: BMW's screen comes first */
        service: () => kind,
        /** a word for the service: a button ("key") or the wheel's track key ("skip") pressed once. -> was it written */
        ask(what, word) {
            if (kind !== 'own') return false;
            try { writeGate(path.join(own, what), word); return true; } catch (e) { o.log('cannot write ' + what + ': ' + String(e && (e.code || e.message) || e)); return false; }
        },
        /** the original iDrive Buttons (or Auto Drive Mode X) runs beside this app: both would answer a button */
        rival() {
            const f = path.join(original, 'gate');
            try { return Date.now() - fs.statSync(f).mtimeMs < FRESH_MS && (kind === 'own' || fs.readFileSync(f, 'utf8') !== text); } catch (e) { return false; }
        },
    };
}

module.exports = { createGate, writeGate, OWN, ORIGINAL, TICK_MS };
