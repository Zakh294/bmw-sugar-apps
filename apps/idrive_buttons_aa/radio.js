'use strict';
/*
 * radio.js - "Radio": the car's own radio on, and back to what played before. No car or kit code: the tests run it on a stand-in.
 *
 * BMW's MediaSource lists the sources ({ sourceId, instanceId, playerType, ... }) and has the method selectSource. Nobody has written down its
 * arguments: they are filled in from the unit's own description of the method (as in aa.js), each from the field of the source with that
 * name. The radio: the tuner that played last, else the first of ORDER. A unit that lists no sources: only BMW's media screen opens.
 */
const TUNER = { 0: 'TUNER_AM', 1: 'TUNER_FM', 2: 'TUNER_PRESETS', 3: 'TUNER_TRF', 4: 'TUNER_RADIO', 5: 'TUNER_SXM', 6: 'TUNER_TV', 7: 'TUNER_TV_PRESETS', 8: 'MEDIA_PLAYER', 9: 'DYNAMIC_MEDIA_PLAYER' };
const ORDER = ['TUNER_FM', 'TUNER_RADIO', 'TUNER_PRESETS', 'TUNER_SXM', 'TUNER_AM'];
const text = (x) => (typeof x === 'number' ? String(x) : typeof x === 'string' ? x.replace(/\0/g, '').trim() : '');
const why = (e) => String(e && e.message || e).slice(0, 100);

/** a source's playerType as a word */
function typeOf(s) {
    const x = s && s.playerType && typeof s.playerType === 'object' ? (s.playerType.name !== undefined ? s.playerType.name : s.playerType.value) : s && s.playerType;
    return TUNER[x] || String(x === undefined || x === null ? '?' : x).toUpperCase();
}
/** selectSource's arguments for a source */
function argsFor(schema, s) {
    const make = (m, depth) => {
        const t = String(m && m.t || '').toLowerCase(), n = String(m && m.n || '');
        if (depth && s[n] !== undefined && t !== 'struct') return s[n];
        if (depth > 6) return 0;
        if (t === 'struct') { const o = {}; (m.e || []).forEach((x) => { o[x.n] = make(x, depth + 1); }); return o; }
        if (/string/.test(t)) return /instance/i.test(n) ? text(s.instanceId) : s.sourceId;
        if (t === 'enum' || t === 'enumeration') return /type/i.test(n) ? typeOf(s) : Object.keys(m.e || {})[0];
        if (/^bool/.test(t)) return true;
        if (/array|buffer/.test(t)) return [];
        return 0;
    };
    return schema && schema.t ? make(schema, 0) : { sourceId: s.sourceId };
}

/**
 * o: { schema() -> selectSource's schema or null, select(args) -> Promise, read(field) -> Promise (asked again on a press), show() -> Promise: BMW's media
 *      screen, saved: { id } the last tuner, save(the same), setTimeout, log(line) }
 */
function createRadio(o) {
    let list = null, active = '', last = o.saved && text(o.saved.id), before = '', told = '';
    const find = (id) => (id && list ? list.find((s) => s && text(s.sourceId) === id) : undefined);
    const tuner = (s) => ORDER.indexOf(typeOf(s)) >= 0;
    function note() {
        // kinds only: a source's id can hold a phone's name
        const s = find(active), line = (list ? list.map(typeOf).join(' ') : 'no list') + '; on: ' + (s ? typeOf(s) + ' ' + text(s.instanceId) : active ? 'not in the list' : 'not said');
        if (line !== told) { told = line; o.log('sources: ' + line); }
        if (s && tuner(s) && last !== active) { last = active; if (o.save) o.save({ id: last }); }
    }
    const onSources = (v) => { const l = Array.isArray(v) ? v : v && (Array.isArray(v.sources) ? v.sources : v.value); if (Array.isArray(l)) { list = l; note(); } };
    const onActive = (v) => { active = text(v && typeof v === 'object' ? (v.activeSourceId !== undefined ? v.activeSourceId : v.value) : v); note(); };
    const ask = (f, fn) => Promise.resolve().then(() => o.read(f)).then(fn, (e) => o.log('sources: ' + f + ': ' + why(e)));
    async function select(s) {
        const args = argsFor(o.schema(), s);
        const r = await o.select(args), k = r && typeof r === 'object' && Object.keys(r).find((n) => /error|result/i.test(n)), v = k ? r[k] : undefined;
        if (v !== undefined && v !== null && v !== 0 && v !== true && ['OK', 'E_OK', 'NO_ERROR', 'SUCCESS'].indexOf(v) < 0) throw new Error(String(v));
        o.log('source ' + typeOf(s) + ' asked (' + Object.keys(args).join(', ') + ')');
    }
    return {
        onSources, onActive,
        /** the radio on, with BMW's screen. Never rejects */
        async open() {
            if (!list || !list.length || !active) { await ask('sources', onSources); await ask('activeSourceId', onActive); }
            const now = find(active), to = find(last) || (list || []).filter(tuner).sort((a, b) => ORDER.indexOf(typeOf(a)) - ORDER.indexOf(typeOf(b)))[0];
            if (now && tuner(now)) o.log('radio: on already');
            else if (!to) o.log('radio: the car lists none, its media screen only');
            else { before = now ? active : ''; await select(to).catch((e) => { before = ''; o.log('radio refused: ' + why(e)); }); }
            await Promise.resolve().then(() => o.show()).catch((e) => o.log('media screen: ' + why(e)));
        },
        /** back to what open() took over from, if the radio is still on */
        async back() {
            const s = find(before), now = find(active);
            before = '';
            if (s && now && tuner(now)) await select(s).catch((e) => o.log('source refused: ' + why(e)));
        },
        /** the arguments of selectSource, for the log */
        takes() { const s = o.schema(); return s && s.e ? s.e.map((m) => m.n + ':' + m.t).join(', ') : 'not described'; },
    };
}

module.exports = { createRadio, argsFor, typeOf };
