'use strict';
/*
 * applog.js - the app's log: the kit's own file kept small, and its rows for the log page. After shakhid's applog.js
 * (shakhid/idrive7-apps, MIT). Written in English; the same warning at most once a minute. No car code here.
 */
const fs = require('fs');
const { tr } = require('./view');
const ROWS = 60, WIDTH = 96, TAIL_BYTES = 48 * 1024, MAX_BYTES = 128 * 1024, KEEP_BYTES = 64 * 1024, LOOK_EVERY = 50, SAME_MS = 60000, LINE_MAX = 260;

/* log: the kit's. o: { file, now() } */
function createLog(log, o) {
    const now = o && o.now || Date.now;
    let seen = {}, n = 0;
    const write = (lvl, line) => { if (o && o.file && n++ % LOOK_EVERY === 0) trim(o.file); log[lvl](line); };
    const limited = (lvl) => (line) => {
        const t = now(), at = seen[line];
        if (at !== undefined && t - at < SAME_MS && t >= at) return;
        if (Object.keys(seen).length > 100) seen = {};
        seen[line] = t;
        write(lvl, line);
    };
    return { info: (l) => write('info', l), debug() {}, warn: limited('warn'), error: limited('error') };
}
/* the end of the file, whole lines; '' when there is none */
function tail(file, bytes) {
    let fd;
    try { fd = fs.openSync(file, 'r'); } catch (e) { return ''; }
    try {
        const size = fs.fstatSync(fd).size, n = Math.min(size, bytes), buf = Buffer.alloc(n);
        const s = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, n, size - n));
        return n < size ? s.slice(s.indexOf('\n') + 1) : s;
    } catch (e) { return ''; } finally { fs.closeSync(fd); }
}
/* a file over MAX_BYTES keeps its newest KEEP_BYTES */
function trim(file) {
    try { fs.unlinkSync(file + '.1'); } catch (e) { /* there is none */ }
    try {
        if (fs.statSync(file).size <= MAX_BYTES) return;
        fs.writeFileSync(file + '.tmp', tail(file, KEEP_BYTES));
        fs.renameSync(file + '.tmp', file);
    } catch (e) { /* no file yet, or read-only */ }
}
/* the kit's lines that say nothing about the app's work */
const NOISE = /^(click |mapped entry |entry point |state |loop |screen resources done|settings screen done|app start done|widget )|AnalyticsService|^no RHMI component named SETTINGS$/;
/* the file's text -> [{ day, time, bad, msg }], oldest first */
function parse(text) {
    const out = [];
    String(text).split('\n').forEach((l) => {
        const m = /^\d{4}-(\d\d)-(\d\d)T(\d\d:\d\d:\d\d)\.\d+Z (\w+) (.*)$/.exec(l);
        if (!m || m[4] === 'SDK_INFO' || m[4] === 'SDK_WARN') return;
        const msg = m[5].replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, LINE_MAX);
        if (!NOISE.test(msg)) out.push({ day: m[2] + '.' + m[1], time: m[3], bad: m[4] !== 'INFO', msg });
    });
    return out;
}
/* the page's rows, the newest line first: { day } | { time, bad, msg } | { more: the rest of a long line } */
function rows(file) {
    const out = [];
    let day = null;
    for (const l of parse(tail(file, TAIL_BYTES)).reverse()) {
        if (l.day !== day) { day = l.day; out.push({ day: day + ' (UTC)' }); }
        out.push({ time: l.time, bad: l.bad, msg: l.msg.slice(0, WIDTH) });
        if (l.msg.length > WIDTH) out.push({ more: true, bad: l.bad, msg: l.msg.slice(WIDTH, 2 * WIDTH) });
        if (out.length >= ROWS) break;
    }
    return out.length ? out : [{ msg: tr('Лог поки порожній', 'The log is empty') }];
}
module.exports = { createLog, rows, parse, ROWS, MAX_BYTES, KEEP_BYTES, SAME_MS };
