'use strict';
/*
 * volume.js - one step louder or quieter, as a detent of the volume knob does it: the audio manager's volumeStep on the main sink
 * (org.genivi.am CommandControl; seen in Vizualyse/idrive7's tools/am-source). Never setVolume or a connection's volume: another app's
 * setVolume left the music unable to get louder. Steps go one after the other, at most MAX_WAITING of them wait.
 */
const MAX_WAITING = 6, READ_MS = 700, RETRY_MS = 30000;

/** the main sink in getListMainSinks' answer: the one called MainSink, else the lowest number */
function mainSink(r) {
    const l = Array.isArray(r) ? r : (r && (r.listMainSinks || r[Object.keys(r).find((k) => Array.isArray(r[k]))])) || [];
    const ok = l.filter((s) => s && Number.isFinite(Number(s.sinkID)));
    const m = ok.find((s) => /^main_?sink$/i.test(String(s.name).replace(/\0/g, '').trim())) || ok.sort((a, b) => a.sinkID - b.sinkID)[0];
    return m ? Number(m.sinkID) : null;
}

/** o: { call(method, args) -> Promise, setTimeout, clearTimeout, now(), log(line) } */
function createVolume(o) {
    let sink = null, waiting = 0, line = Promise.resolve(), sum = 0, timer = null, bad = '', badAt = -Infinity;
    const find = () => (sink !== null ? Promise.resolve(sink) : o.call('getListMainSinks', {}).then((r) => { sink = mainSink(r); if (sink === null) sink = 1; o.log('volume: main sink ' + sink); return sink; }));
    // what came of it, once the steps are over: for the log
    const later = () => {
        if (timer) o.clearTimeout(timer);
        timer = o.setTimeout(() => {
            timer = null;
            const n = sum;
            sum = 0;
            o.call('getVolume', { sinkID: sink }).then((r) => o.log('volume: ' + (n > 0 ? '+' : '') + n + ' steps, now ' + JSON.stringify(r)), () => o.log('volume: ' + (n > 0 ? '+' : '') + n + ' steps'));
        }, READ_MS);
    };
    return {
        /** d: 1 louder, -1 quieter. Never rejects */
        step(d) {
            if (waiting >= MAX_WAITING) return Promise.resolve(false);
            waiting++;
            line = line.then(find).then((id) => o.call('volumeStep', { sinkID: id, step: d > 0 ? 1 : -1 })).then(() => { sum += d > 0 ? 1 : -1; later(); return true; }, (e) => {
                const why = String(e && e.message || e).slice(0, 100);
                if (why !== bad || o.now() - badAt > RETRY_MS) { bad = why; badAt = o.now(); o.log('volume failed: ' + why); }
                return false;
            }).then((r) => { waiting--; return r; });
            return line;
        },
    };
}

module.exports = { createVolume, mainSink, MAX_WAITING };
