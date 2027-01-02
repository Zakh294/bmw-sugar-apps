'use strict';
/*
 * tracks.js - "Next track" / "Previous track" on a key or the knob, without car or kit code (tests run it on a stand-in).
 * BMW's MediaPlayer has sendButtonEvent({ button: ITEM_NEXT | ITEM_PREV, action: PRESS | RELEASE }), as the steering wheel's
 * keys do it (tried in the car with NAV Probe 0.5.5 on 2026-12-26, CarPlay playing). One PRESS and a RELEASE PRESS_MS later, never a
 * PRESS without its RELEASE. With ITEM_NEXT kept pressed nothing winds (the car, 2026-12-26, 0.4.9).
 * "Fast-forward / rewind on hold" (windHold): a hold let go within AFTER_MS more is a track. Held on, the player gets the buttons
 * it has for that, FAST_FWD / FAST_BWD, PRESS now and RELEASE on letting go; its playerState LOOK_MS later says whether it
 * winds, if not SCAN_NEXT / SCAN_PREV is tried (names from other authors' code; what the player says is in the log). WIND_MS at
 * the longest; a refused RELEASE is sent again: a lost one would wind on.
 * Each player is an instance of its own (CarPlayMedia, ExternalDeviceBtA...). The one that plays: what MediaSource says; the
 * radio has none, so nothing is sent. MediaSource not answering (the owner's car): the first of PLAYERS that says it plays; none
 * does (paused): the one that played last (each one's playerState is listened to), else one that says it is paused, else Android Auto's.
 * Up to 0.5.3 a paused song on USB or Bluetooth sent the track to CarPlay's player: nothing happened.
 * No name of a song or a phone is logged (a source's id can hold one).
 * From shakhid/idrive7-apps, apps/idrive_buttons (MIT).
 *
 * 0.2.0: Android Auto's player takes ITEM_NEXT without an error and plays on (the owner's X3, 2027-01-02). So there are WAYS now, tried in
 * turn until the song changes (its data or its time, LOOK_FOR_MS at most; no names in the log), and the one that did it is kept for that player:
 * "wheel": our service presses the steering wheel's own track key in the HMI, "player": sendButtonEvent, "phone": the same to the Bluetooth
 * player, for Android Auto only (the phone is on both). Not playing, or nothing to compare: the first way that takes it is the only one.
 */
const WAYS = ['wheel', 'player', 'phone'], AAP = 'AndroidAutoProjected', PHONE = 'ExternalDeviceBtA', LOOK_FOR_MS = 2500, LOOK_EACH_MS = 250, GIVE_UP = 3;
const PRESS_MS = 200, STATE_MS = 400, QUEUE = 5, WIND_MS = 60000, AGAIN_MS = 300, TRIES = 3, AFTER_MS = 600, LOOK_MS = 800;
const WINDS = { ITEM_NEXT: ['FAST_FWD', 'SCAN_NEXT'], ITEM_PREV: ['FAST_BWD', 'SCAN_PREV'] };
// (Android Auto's player first here; the original has CarPlay's first)
const PLAYERS = ['AndroidAutoProjected', 'ExternalDeviceBtA', 'ExternalDeviceBtB', 'ExternalDeviceUsbFrontA', 'ExternalDeviceUsbFrontB', 'CarPlayMedia'];
const text = (x) => (typeof x === 'number' ? String(x) : typeof x === 'string' ? x.replace(/\0/g, '').trim() : '');
const why = (e) => String(e && e.message || e).slice(0, 80);

/** MediaPlayer.playerState: does it play? */
function plays(v) {
    const x = v && typeof v === 'object' ? (v.name !== undefined ? v.name : v.value) : v;
    return typeof x === 'number' ? x === 1 || x === 4 || x === 5 : /(^|_)PLAY$|FAST_(FORWARD|BACKWARD)/i.test(String(x));
}

/** MediaPlayer.playerState: is it paused? */
function paused(v) {
    const x = v && typeof v === 'object' ? (v.name !== undefined ? v.name : v.value) : v;
    return typeof x === 'number' ? x === 2 : /PAUSE/i.test(String(x));
}

/** MediaPlayer.playerState: does it wind? */
function winds(v) {
    const x = v && typeof v === 'object' ? (v.name !== undefined ? v.name : v.value) : v;
    return typeof x === 'number' ? x === 4 || x === 5 : /FAST_(FORWARD|BACKWARD)/i.test(String(x));
}

/**
 * o: { watch(handlers) -> Promise: MediaSource's sources and activeSourceId, player(instance) -> Promise<{ call(method, args), get(field, ms),
 *      on(field, fn) (may be missing) }> (the same one again for the same instance), setTimeout, clearTimeout (for a wind only), log(line),
 *      wheel('next' | 'prev') -> Promise<null: pressed, or why not> (may be missing), saved: { player: way }, save(the same) }
 */
function createTracks(o) {
    let active = '', list = null, started = false, played = '', waiting = 0, last = Promise.resolve();
    const wait = (ms) => new Promise((res) => o.setTimeout(res, ms));
    const heard = {}, proved = Object.assign({}, o.saved), failed = {};
    /** listens to a player's state once: which one played last */
    const listen = (inst, p) => {
        if (heard[inst] === p || typeof p.on !== 'function') return;
        heard[inst] = p;
        Promise.resolve().then(() => p.on('playerState', (v) => { if (plays(v)) played = inst; })).catch(() => { delete heard[inst]; });
    };
    const warm = (inst) => Promise.resolve().then(() => o.player(inst)).then((p) => listen(inst, p)).catch(() => { /* tried again on the press */ });
    /** the playing source's player, '' when it has none (the radio), null when not known */
    function named() {
        const s = active && list ? list.find((x) => x && text(x.sourceId) === active) : null;
        return s ? text(s.instanceId) : null;
    }
    /** -> [the player, how it was found] */
    async function find() {
        const states = await Promise.all(PLAYERS.map((inst) => Promise.race([
            Promise.resolve().then(() => o.player(inst)).then((p) => p.get('playerState', STATE_MS)).catch(() => null),
            wait(STATE_MS).then(() => null)])));
        const on = PLAYERS[states.findIndex(plays)], still = PLAYERS[states.findIndex(paused)];
        if (on) { played = on; return [on, 'found by its state']; }
        if (played) return [played, 'played last, state ' + JSON.stringify(states[PLAYERS.indexOf(played)])];
        return still ? [still, 'paused'] : [PLAYERS[0], 'none plays'];
    }
    async function where(button) {
        const known = named(), found = known === null ? await find() : null, inst = found ? found[0] : known;
        if (!inst) { o.log(button + ': the source has no player'); return null; }
        return { p: await o.player(inst), inst, to: inst + (found ? ' (' + found[1] + ')' : '') };
    }
    const quiet = (x) => Promise.resolve(x).then(() => null, (e) => e);
    const press = (p, button) => quiet(p.call('sendButtonEvent', { button, action: 'PRESS' }));
    async function release(p, button, tries) {
        let bad = null;
        for (let i = 0; i < tries; i++) {
            if (i) await wait(AGAIN_MS);
            bad = await quiet(p.call('sendButtonEvent', { button, action: 'RELEASE' }));
            if (!bad) break;
        }
        return bad;
    }
    /** one press by sendButtonEvent: null or what went wrong */
    async function tell(p, button) {
        const down = press(p, button);
        await wait(PRESS_MS);
        const up = await release(p, button, 1);
        return (await down) || up;
    }
    const ask = (p, f) => Promise.race([Promise.resolve().then(() => p.get(f, STATE_MS)).catch(() => null), wait(STATE_MS + 50).then(() => null)]);
    /** what is playing now, to compare: { song, at }, null when the player does not say */
    async function song(p) {
        const r = await Promise.all([ask(p, 'currentItemMetadata'), ask(p, 'currentItemTime')]), t = r[1] && Number(r[1].elapsed);
        return r[0] === null || r[0] === undefined ? null : { song: JSON.stringify(r[0]), at: t >= 0 ? t : null };
    }
    /** has the song changed (or begun again)? */
    async function moved(p, was) {
        for (let ms = 0; ms < LOOK_FOR_MS; ms += LOOK_EACH_MS) {
            await wait(LOOK_EACH_MS);
            const s = await song(p);
            if (s && (s.song !== was.song || s.at !== null && was.at !== null && s.at < was.at)) return true;
            if (waiting > 1) return null;              // the next press is waiting: not looked at longer
        }
        return false;
    }
    async function send(button) {
        const w = await where(button).catch((e) => { o.log(button + ': no player: ' + why(e)); return null; });
        const to = w ? w.to : 'the source', inst = w ? w.inst : '', known = proved[inst] || (failed[inst] >= GIVE_UP ? WAYS[0] : '');
        const was = w && !known && plays(await ask(w.p, 'playerState')) ? await song(w.p) : null;
        const ways = WAYS.filter((x) => (x === 'wheel' ? o.wheel : x === 'phone' ? inst === AAP : w)).sort((a, b) => (b === known) - (a === known));
        let taken = 0;
        for (const way of ways) {
            const bad = await Promise.resolve().then(() => (way === 'wheel' ? o.wheel(button === 'ITEM_NEXT' ? 'next' : 'prev') : way === 'player' ? tell(w.p, button) : o.player(PHONE).then((p) => tell(p, button)))).catch((e) => e);
            if (bad) { o.log(button + ' by ' + way + ': ' + why(bad)); continue; }
            taken++;
            const ok = was ? await moved(w.p, was) : null;
            o.log(button + ' by ' + way + ': sent to ' + to + (ok === null ? '' : ok ? ', the song changed' : ', the song did not change'));
            if (ok) { proved[inst] = way; if (o.save) o.save(proved); }
            if (ok !== false) return;
        }
        if (taken) failed[inst] = (failed[inst] || 0) + 1;
    }
    /** a hold: until is done when it is let go */
    async function hold(button, until) {
        let gone = false, timer = null;
        const end = new Promise((res) => {
            timer = o.setTimeout(() => { gone = true; o.log('held ' + WIND_MS / 1000 + ' s: let go'); res(); }, WIND_MS);
            until.then(() => { gone = true; o.clearTimeout(timer); res(); });
        });
        await Promise.race([end, wait(AFTER_MS)]);
        if (gone) return send(button);
        const w = await where(button);
        for (const b of w ? WINDS[button] : []) {
            if (gone) break;
            const down = press(w.p, b);
            await Promise.race([end, wait(LOOK_MS)]);
            const state = gone ? null : await w.p.get('playerState', STATE_MS).catch(() => null), refused = gone ? null : await Promise.race([down, wait(STATE_MS).then(() => null)]);
            const on = !refused && (state === null || winds(state));
            if (!gone) o.log(b + ': ' + w.to + ', ' + (refused ? 'refused: ' + why(refused) : 'state ' + JSON.stringify(state)));
            if (on) await end;
            const bad = await release(w.p, b, TRIES);
            if (bad) o.log(b + ' RELEASE failed: ' + why(bad));
            if (on) break;
        }
        return end;                                    // the next one waits until this is let go
    }
    return {
        /** a key is set to a track: connect ahead of the first press (a service answers only some time after). Once */
        start() {
            if (started) return;
            started = true;
            Promise.resolve().then(() => o.watch({
                // (the radio, radio.js, listens to the same two)
                sources: (v) => { const l = Array.isArray(v) ? v : v && v.sources; if (Array.isArray(l)) { list = l; if (named()) warm(named()); } },
                activeSourceId: (v) => { active = text(v && typeof v === 'object' ? v.activeSourceId || v.value : v); if (named()) warm(named()); },
            })).catch((e) => o.log('sources: ' + why(e))).then(() => PLAYERS.reduce((p, inst) => p.then(() => warm(inst)), Promise.resolve()));
        },
        /** one track on; quick presses one after the other. until: a Promise, done when the hold is let go (winds if held on) */
        play(button, until) {
            if (waiting >= QUEUE) return Promise.resolve();
            waiting++;
            last = last.then(() => (until ? hold(button, until) : send(button))).catch((e) => o.log(button + ' failed: ' + why(e))).then(() => { waiting--; });
            return last;
        },
    };
}

module.exports = { createTracks, plays, paused, PLAYERS, PRESS_MS, STATE_MS, QUEUE, WIND_MS, TRIES, winds };
