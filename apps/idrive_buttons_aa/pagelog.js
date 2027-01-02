'use strict';
/*
 * pagelog.js - the section "Log" of the Settings page: the newest lines of the app's log or of the service's, and both as QR codes for a
 * phone's camera (the kit's qrlog.js). After shakhid's pagelog.js (shakhid/idrive7-apps, MIT).
 */
const D = require('./draw');
const applog = require('./applog');
const { tr } = require('./view');

const C = D.C, ROWS = 8, RH = 42, Y0 = 102, X = 428, W = 1148;
const SIZES = [['large', () => tr('великий', 'large')], ['medium', () => tr('середній', 'medium')], ['small', () => tr('малий', 'small')]];

/* the lines of the service's log (svclog.js, "dd.mm hh:mm:ss text", oldest first), newest first */
function serviceRows(lines) {
    const out = [];
    lines.slice().reverse().forEach((l) => {
        const m = /^(\d\d\.\d\d) (\d\d:\d\d:\d\d) (.*)$/.exec(l), day = m && m[1] + ' (UTC)';
        if (!m) { out.push({ msg: l }); return; }
        if (!out.some((r) => r.day === day)) out.push({ day });
        out.push({ time: m[2], msg: m[3] });
    });
    return out.length ? out : [{ msg: tr('Логу служби немає: встанови її і перезапусти машину', 'No service log: install the service and restart the car') }];
}

/* o: { file, name, service() -> the newest lines of the service's log } */
function createLogPage(o) {
    let svc = false, rows = [], off = 0, qr = null, first = null;
    const svcLines = () => { const l = o.service ? o.service() : []; return l.length ? ['== service log (UTC)'].concat(l) : []; };
    const load = () => { rows = svc ? serviceRows(o.service()) : applog.rows(o.file); off = 0; first = rows.length > 1 && rows[0].day ? rows.shift() : null; };
    const max = () => Math.max(0, rows.length - ROWS);
    const makeCodes = () => {
        const qrlog = require('./kit/qrlog');
        const size = SIZES[qr.size][0];
        qr.list = qrlog.pages([qrlog.logText(o.file)].concat(svcLines()).join('\n'), size, o.name);
        qr.version = qrlog.SIZES[size].version;
        qr.page = Math.min(qr.page, qr.list.length - 1);
        qr.code = null;
    };
    const turn = (d) => { qr.page = (qr.page + d + qr.list.length) % qr.list.length; qr.code = null; };
    let carry = 0;
    const api = {
        open() { qr = null; svc = false; load(); },
        /* a finger or the knob: dy px down the list; false at its end */
        scroll(dy) {
            if (qr) return false;
            carry += dy / RH;
            const n = carry < 0 ? Math.ceil(carry) : Math.floor(carry), to = Math.max(0, Math.min(max(), off + n));
            carry -= n;
            const at = off;
            off = to;
            if (off === at && (dy > 0 ? off >= max() : off <= 0)) { carry = 0; return false; }
            return true;
        },
        draw(cv, p) { if (qr) drawCode(cv, p); else drawRows(cv, p); },
        state: () => ({ svc, off, rows: rows.length, qr: qr && { page: qr.page, pages: qr.list.length, size: SIZES[qr.size][0] } }),
    };
    const button = (cv, p, key, x, y, w, s, run, on) => { D.pill(cv, x, y, w, 46, s, on || p.on(key)); cv.target(x, y, w, 46, () => { run(); p.paint(); }, key, 23); };
    function drawRows(cv, p) {
        const right = X + W - 24;
        D.panel(cv, X, 44, W, 468, svc ? tr('Лог служби', 'Service log') : tr('Останні події', 'Newest lines'));
        const shown = rows.slice(off, off + ROWS), day = rows.slice(0, off + 1).reverse().find((r) => r.day) || first;
        if (day) D.text(cv, day.day, right, 86, 21, C.dim, { a: 'right' });
        shown.forEach((r, i) => {
            const y = Y0 + i * RH + 28;
            if (i && !r.more) cv.fillRect(X + 18, y - 29, W - 50, 1, C.line);
            if (r.day) { D.text(cv, r.day, X + 18, y, 21, C.dim); return; }
            const c = r.bad ? C.red : /^(start |starting )/.test(r.msg) ? C.ok : /^Android Auto/.test(r.msg) ? C.light : null;
            if (c) cv.circle(X + 28, y - 8, 6, c); else if (r.time) cv.arc(X + 28, y - 8, 4, 6, 0, 360, C.dim);
            if (r.time) D.text(cv, r.time, X + 48, y, 22, C.dim);
            const mx = r.time || r.more ? 158 : 18;
            D.text(cv, r.msg, X + mx, y, 23, c ? C.text : '#b6bfcc', { max: right - X - mx - 8 });
        });
        const H = ROWS * RH, bx = X + W - 12;
        if (max()) {
            const bh = Math.max(40, H * ROWS / rows.length), by = Y0 + (H - bh) * off / max();
            cv.fillRect(bx, Y0, 4, H, [255, 255, 255, 24]);
            cv.roundRect(bx, by, 4, bh, 2, [255, 255, 255, 176]);
            cv.scroll = { y: Y0, bar: { x: bx, y: by, w: 4, h: bh } };
        }
        const list = [['log:new', tr('Останні події', 'Newest lines'), () => { svc = false; load(); }, !svc],
        ]
            .concat(o.service ? [['log:service', tr('Лог служби', 'Service log'), () => { svc = true; load(); }, svc]] : [],
                [['log:qr', tr('На телефон (QR)', 'To your phone (QR)'), () => { qr = { page: 0, size: 1 }; makeCodes(); }, false]]);
        const w = (W - 36 - 12 * (list.length - 1)) / list.length;
        list.forEach((b, i) => button(cv, p, b[0], X + 18 + i * (w + 12), 454, w, b[1], b[2], b[3]));
    }
    function drawCode(cv, p) {
        if (!qr.code) qr.code = require('./kit/qr').encode(qr.list[qr.page], { version: qr.version, ecl: 'L' });
        const q = qr.code, n = q.size + 8, k = cv.place ? cv.place.scale : 1;
        // black on white with its quiet zone, each module a whole number of the screen's pixels
        const m = Math.max(1, Math.floor(464 * k / n)) / k, side = m * n;
        const snap = (v, o2) => (cv.place ? (Math.round(v * k + o2) - o2) / k : Math.round(v));
        const x0 = snap(X, cv.place ? cv.place.ox : 0), y0 = snap(46 + (464 - side) / 2, cv.place ? cv.place.oy : 0);
        cv.fillRect(x0, y0, side, side, '#ffffff');
        for (let y = 0; y < q.size; y++) {
            for (let x = 0; x < q.size;) {
                let e = x;
                while (e < q.size && q.get(e, y)) e++;
                if (e > x) cv.fillRect(x0 + (x + 4) * m, y0 + (y + 4) * m, (e - x) * m, m, '#000000');
                x = e + 1;
            }
        }
        const tx = x0 + side + 24, room = X + W - tx, half = (room - 48) / 2;
        D.panel(cv, tx, 44, room, 468, tr('Лог на телефон', 'Log to your phone'));
        D.text(cv, tr('Сторінка ', 'Page ') + (qr.page + 1) + tr(' з ', ' of ') + qr.list.length, tx + 18, 142, 36, C.text, { bold: true });
        [tr('Сфотографуй кожну сторінку', 'Take a photo of every page'), tr('і надішли фото в чат.', 'and send them to the developer.'),
            tr('Найновіші записи на сторінці 1.', 'The newest lines are on page 1.')].forEach((s, i) => D.text(cv, s, tx + 18, 194 + i * 36, 25, C.text, { max: room - 36 }));
        D.text(cv, tr('Розмір: ', 'Size: ') + SIZES[qr.size][1](), tx + 18, 316, 25, C.dim);
        D.text(cv, tr('Погано читається? Вибери великий розмір.', 'Hard to scan? Choose the large size.'), tx + 18, 350, 22, C.dim, { max: room - 36 });
        [['qr:next', tr('Наступна', 'Next page'), () => turn(1)], ['qr:prev', tr('Попередня', 'Previous page'), () => turn(-1)],
            ['qr:size', tr('Розмір коду', 'Code size'), () => { qr.size = (qr.size + 1) % SIZES.length; qr.page = 0; makeCodes(); }],
            ['qr:back', tr('Назад до логу', 'Back to the log'), () => { qr = null; }]]
            .forEach((b, i) => button(cv, p, b[0], tx + 18 + (i % 2) * (half + 12), 392 + (i > 1 ? 58 : 0), half, b[1], b[2], false));
    }
    return api;
}

module.exports = { createLogPage, serviceRows, ROWS };
