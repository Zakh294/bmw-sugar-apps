'use strict';
/*
 * svclog.js - the log of iDrive Buttons AA service (tool sugar-buttongate), which has no screen of its own: for the "Log" screen
 * and the QR codes. Read only. No car or kit code here. From shakhid/idrive7-apps (MIT).
 *
 * A line of its file: "<epoch ms> start ..." or "<epoch ms> nav hidden" / "new|ccu <service>.<method> ...". The other
 * services the hook saw once ("new", not FrontCCU's b508) say nothing here and are left out.
 */
const fs = require('fs');

const FILE = '/var/opt/sugar-buttongate/log/hmi.log';
const two = (n) => (n < 10 ? '0' : '') + n;
// in UTC, as the app's log
const stamp = (d) => two(d.getUTCDate()) + '.' + two(d.getUTCMonth() + 1) + ' ' + two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()) + ':' + two(d.getUTCSeconds());

/** the newest lines, oldest first; [] when there is no log (not installed, or the car not restarted since) */
function lines(newest, file) {
    let text;
    try { text = fs.readFileSync(file || process.env.MGU_NBG_LOG || FILE, 'utf8'); } catch (e) { return []; }
    const out = [];
    text.split('\n').forEach((l) => {
        const m = /^(\d{10,})\s+(.*)$/.exec(l);
        if (!m || (/^new /.test(m[2]) && !/^new b508\./.test(m[2]))) return;
        out.push(stamp(new Date(Number(m[1]))) + ' ' + m[2].slice(0, 160));
    });
    return out.slice(-newest);
}

/** what the service wrote since (epoch ms) about a press asked for: the first line that begins with word, or '' */
function answer(since, word, file) {
    let text;
    try { text = fs.readFileSync(file || process.env.MGU_NBG_LOG || FILE, 'utf8'); } catch (e) { return ''; }
    const l = text.split('\n').slice(-60).find((x) => { const m = /^(\d{10,})\s+(.*)$/.exec(x); return m && Number(m[1]) >= since && m[2].indexOf(word) === 0; });
    return l ? l.replace(/^\d+\s+/, '') : '';
}

module.exports = { lines, answer, FILE };
