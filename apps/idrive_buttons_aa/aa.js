'use strict';
/*
 * aa.js - Android Auto's screen, asked for from the car. No car or kit code: the tests run it on a fake clock.
 *
 * AndroidAutoProjectedManager (SOME/IP 0xfb73) has requestProjectedUi, as CarLife's manager has ({ appModule: 'CarLife' }). Which words
 * Android Auto's takes is not written down anywhere we know of, but the unit's own description of the method, which the installer puts
 * beside the app, lists them: schema { t: 'Struct', e: [{ n: name, t: 'Enum', e: { WORD: number } }] }. argsFor() fills it in.
 *
 * Is a phone there? entryButtonVisibility: { main, media, communication, navigation }, main true with Android Auto on (seen in two cars).
 * Said false: nothing is asked (CarLife asked for without a phone left the screen black), the screen of setting "aaNone" opens.
 *
 * Second way, when the car refuses the request: the HMI is asked for Android Auto's screen by its number. That number is not known
 * either, so it is learned: the screen in front while the car names Android Auto as the active application, or while it says that
 * Android Auto's picture runs, or the one that stays in front after "teach" was pressed and the person opened Android Auto by hand.
 *
 * The car's own screen may come over Android Auto after the press: looked at CHECKS ms later, asked again at most once for each, and
 * never after another key, the knob or a gesture (cancel()).
 */
const CHECKS = [700, 1500], TEACH_MS = 60000, STAY_MS = 4000;
const WORDS = { maps: /nav|map/i, music: /media|audio|music/i, phone: /comm|phone|tel|call/i };
const OTHER = /nav|map|media|audio|music|comm|phone|tel|call|speech|voice|assist|none|inval|unknown|undef/i;

/** the word of an enum { WORD: number } for 'main' | 'maps' | 'music' | 'phone'; without one of its own the main screen's */
function pick(items, kind) {
    const all = Object.keys(items || {});
    const own = WORDS[kind] && all.find((w) => WORDS[kind].test(w.replace(/android_?auto/i, '')));
    return own || all.find((w) => !OTHER.test(w.replace(/android_?auto/i, ''))) || all[0];
}
/** the arguments a method's schema asks for */
function argsFor(schema, kind) {
    const make = (s, depth) => {
        const t = String(s && s.t || '').toLowerCase();
        if (depth > 6) return 0;
        if (t === 'struct') { const o = {}; (s.e || []).forEach((m) => { o[m.n] = make(m, depth + 1); }); return o; }
        if (t === 'enum' || t === 'enumeration') return pick(s.e, kind);
        if (t === 'bool' || t === 'boolean') return true;
        if (/string/.test(t)) return '';
        if (/array|buffer/.test(t)) return [];
        return 0;
    };
    const a = schema && schema.t ? make(schema, 0) : {};
    return a && typeof a === 'object' ? a : {};
}
/** the same in one line, for the log: "appModule: AndroidAuto|AndroidAutoMedia" */
const describe = (schema) => ((schema && schema.e) || []).map((m) => m.n + ': ' + (m.e && !Array.isArray(m.e) ? Object.keys(m.e).join('|') : m.t)).join(', ') || 'no arguments';

const idOf = (c) => (c && typeof c === 'object' && c.visibleContext !== undefined && c.visibleContext !== null ? Number(c.visibleContext) : null);
const truth = (v, k) => { const x = v && typeof v === 'object' ? (v[k] !== undefined ? v[k] : v.value) : v; return x === true || x === 1 || x === 'true' ? true : x === false || x === 0 || x === 'false' ? false : null; };
function refused(r) {
    if (!r || typeof r !== 'object') return null;
    const k = Object.keys(r).find((n) => /error|result/i.test(n)), v = k ? r[k] : undefined;
    return v === undefined || v === null || v === 0 || v === true || ['OK', 'E_OK', 'NO_ERROR', 'SUCCESS'].indexOf(v) >= 0 ? null : String(v);
}

/**
 * o: { schema() -> the method's schema or null, request(args) -> Promise, screen(context) -> Promise (by its number), none() -> Promise: no phone,
 *      bmw: [numbers of BMW's own screens], saved: a context or null, save(context), setTimeout, now(), log(line) }
 */
function createAa(o) {
    let there = null, streaming = null, front = null, frontAt = -Infinity, app = '', ticket = 0, teaching = 0, learned = o.saved && idOf(o.saved) !== null ? o.saved : null;
    let last = null;
    const bmw = (id) => o.bmw.indexOf(id) >= 0;
    // (its picture goes on and off with its screen: the owner's X3, 2027-01-02)
    const shown = () => { if (streaming !== null) return streaming; const id = idOf(front); return learned && id !== null ? id === idOf(learned) : null; };
    /* sure: by its name or by hand, not only because its picture ran at that time */
    function learn(c, why, sure) {
        const id = idOf(c);
        if (id === null || bmw(id) || (learned && (learned.sure && !sure || idOf(learned) === id && learned.sure === !!sure))) return;
        learned = { visibleContext: id, focusIndex: c.focusIndex | 0, listIndex: c.listIndex | 0, sure: !!sure };
        o.log('Android Auto screen is ' + id + ' (' + why + ')');
        o.save(learned);
    }
    const named = () => { if (there !== false && /android|aap/i.test(app)) learn(front, 'application ' + app, true); };
    const attempt = (fn) => Promise.resolve().then(fn).then((r) => { const e = refused(r); if (e) throw new Error(e); return true; });

    function ask(kind, first) {
        const schema = o.schema(), args = argsFor(schema, kind), t0 = o.now();
        return attempt(() => o.request(args)).then(() => {
            last = { ok: true, by: 'request' };
            if (first) o.log('Android Auto asked ' + JSON.stringify(args) + ', answered in ' + Math.round(o.now() - t0) + ' ms');
            return true;
        }, (e) => {
            const why = String(e && e.message || e).slice(0, 100);
            o.log('Android Auto refused ' + JSON.stringify(args) + ': ' + why);
            if (!learned) { last = { ok: false, why }; throw new Error(why); }
            return attempt(() => o.screen({ visibleContext: learned.visibleContext, focusIndex: learned.focusIndex, listIndex: learned.listIndex })).then(() => { last = { ok: true, by: 'number' }; o.log('Android Auto asked by its screen ' + idOf(learned)); return true; },
                (e2) => { last = { ok: false, why: String(e2 && e2.message || e2).slice(0, 100) }; o.log('Android Auto by its screen refused: ' + last.why); throw e2; });
        });
    }
    return {
        /** true / false, null = the car has not said */
        connected: () => there,
        /** is it in front? true / false / null: not known */
        shown,
        learned: () => idOf(learned),
        teaching: () => teaching > 0,
        last: () => last,
        /** kind: 'main' | 'maps' | 'music' | 'phone'. Never rejects: -> was it asked for */
        open(kind) {
            const mine = ++ticket;
            if (there === false) { o.log('Android Auto: no phone'); return Promise.resolve().then(() => o.none()).then(() => false, () => false); }
            return ask(kind, true).then(() => {
                if (mine !== ticket) return true;
                CHECKS.forEach((ms) => o.setTimeout(() => {
                    if (mine !== ticket || there === false || shown() !== false || !bmw(idOf(front))) return;      // only a screen known to be BMW's own is in its place
                    o.log('screen ' + idOf(front) + ' came over Android Auto: asked again');
                    ask(kind, false).catch(() => {});
                }, ms));
                return true;
            }, () => false);
        },
        /** the driver does something else: nothing is asked again */
        cancel() { ticket++; },
        /** the person opens Android Auto by hand now: the screen that stays is remembered */
        teach() {
            const mine = teaching = teaching + 1 || 1;
            learned = null;
            o.log('teach: waiting for Android Auto');
            o.setTimeout(() => { if (teaching === mine) { teaching = 0; o.log('teach: no screen in time'); } }, TEACH_MS);
        },
        onVisibility(v) {
            const x = truth(v && v.entryButtonVisibility || v, 'main');
            if (x === null || x === there) return;
            there = x;
            o.log('Android Auto phone: ' + (x ? 'connected' : 'not connected'));
            if (!x) { ticket++; streaming = null; }
            named();
        },
        onStreaming(v) {
            const x = truth(v, 'isVideoStreaming');
            if (x === null || x === streaming) return;
            streaming = x;
            o.log('Android Auto picture ' + (x ? 'on' : 'off'));
        },
        onApp(v) {
            const x = v && typeof v === 'object' ? (v.currentActiveApplication !== undefined ? v.currentActiveApplication : v.name !== undefined ? v.name : v.value) : v;
            const s = typeof x === 'string' ? x : x && typeof x === 'object' ? JSON.stringify(x) : String(x === undefined ? '' : x);
            if (s === app) return;
            app = s.slice(0, 60);
            named();
        },
        /** HMIContext.currentGraphicalContext */
        onFront(c) {
            if (idOf(c) === null) return;
            const same = idOf(front) === idOf(c);
            front = c;
            if (same) return;
            const at = frontAt = o.now(), id = idOf(c);
            if (bmw(id) || learned && learned.sure && !teaching) return;
            // the application's name may come after its screen: looked at once the screen has stayed
            o.setTimeout(() => {
                if (frontAt !== at || idOf(front) !== id) return;
                if (teaching) { teaching = 0; learn(front, 'shown by hand', true); return; }
                named();
                if (!learned && streaming === true) learn(front, 'its picture is on');
                if (!learned && there) o.log('screen in front ' + id + ', application ' + (app || '?'));
            }, STAY_MS);
        },
    };
}

module.exports = { createAa, argsFor, pick, describe, refused, CHECKS, TEACH_MS, STAY_MS };
