'use strict';
/*
 * draw.js - the parts the drawn pages (pages.js) are made of, in the look of BMW M: the panel with the three stripes, fields,
 * switches, the - and + of a number, and the list of values to choose from. Drawn on the kit's recorder (kit/record.js,
 * 1600 x 520); loaded when the screen is opened first. Nothing about the car is here. From shakhid/idrive7-apps (MIT).
 */
const { list, pill: kitPill } = require('./kit/sheet');
const { tr } = require('./view');

const C = { text: '#f4f7fb', dim: '#8a95a6', light: '#81c4ff', dark: '#2673b5', navy: '#16588e', red: '#e7222e', redText: '#ff5660', sel: '#cc2529',
    ok: '#2ecf78', warn: '#ffb020', box: '#222833', panel: [180, 188, 204, 18], edge: [255, 255, 255, 64], line: [255, 255, 255, 28], track: '#2a313d', bg: '#04060a' };

/* o: a (align: center, right), bold, max (px: a longer text is drawn smaller, down to 0.72 of its size, then cut), font. Returns the width */
function text(cv, s, x, y, size, c, o) {
    o = o || {};
    const opt = { font: o.font || (o.bold ? 'bold' : 'label'), align: o.a || 'left', literal: true };
    s = String(s);
    if (o.max) {
        const w = cv.textWidth(s, size, opt);
        if (w > o.max) {
            size = Math.max(size * 0.72, size * o.max / w);
            while (s.length > 2 && cv.textWidth(s, size, opt) > o.max + 0.5) s = s.replace(/.(\.\.\.)?$/, '') + '...';
        }
    }
    return cv.text(s, x, y, size, c || C.text, opt);
}

function panel(cv, x, y, w, h, title) {
    cv.fillRect(x, y, w, h, C.panel);
    cv.fillRect(x, y, 24, 5, C.light);
    cv.fillRect(x + 27, y, 24, 5, C.navy);
    cv.quad([[x + 54, y], [x + 78, y], [x + 70, y + 5], [x + 54, y + 5]], C.red);
    cv.fillRect(x + 81, y + 1.5, w - 81, 1.6, '#ffffff');
    if (title) text(cv, title, x + 18, y + 42, 27, C.text, { bold: true });
}
const box = (cv, x, y, w, h) => cv.fillRect(x, y, w, h, C.panel);

function toggle(cv, x, y, on) {
    cv.roundRect(x, y, 64, 34, 17, on ? C.red : C.track);
    cv.circle(on ? x + 47 : x + 17, y + 17, 12.5, on ? '#ffffff' : C.dim);
}

/* a chevron: d = 1 to the right, -1 to the left */
function chevron(cv, x, y, d, c, s) {
    s = s || 7;
    cv.line(x - d * s / 2, y - s, x + d * s / 2, y, 3, c);
    cv.line(x + d * s / 2, y, x - d * s / 2, y + s, 3, c);
}
function sign(cv, cx, cy, plus, c, r) {
    r = r || 9;
    cv.fillRect(cx - r, cy - 1.5, 2 * r, 3, c);
    if (plus) cv.fillRect(cx - 1.5, cy - r, 3, 2 * r, c);
}

/* a frame filled as chosen (the controller is on it) or not */
function frame(cv, x, y, w, h, on) {
    cv.roundRect(x, y, w, h, 6, on ? C.sel : C.box);
    cv.strokeRoundRect(x, y, w, h, 6, on ? 2.5 : 1.2, on ? '#ffffff' : C.edge);
}

/* a value that opens its list: f { x, y, w, h, label, icon(cv, x, y), value, none, on, size } */
function field(cv, f) {
    const h = f.h || 46, my = f.y + h / 2, size = f.size || 22;
    frame(cv, f.x, f.y, f.w, h, f.on);
    let left = f.x + 12;
    if (f.icon) { f.icon(cv, f.x + 22, my); left += 32; }
    if (f.label) left += text(cv, f.label, left, my + 6, 18, f.on ? '#ffffff' : C.dim) + 10;
    text(cv, f.value, f.x + f.w - 28, my + size * 0.36, size, f.none && !f.on ? C.dim : C.text, { a: 'right', bold: true, max: f.x + f.w - 28 - left });
    chevron(cv, f.x + f.w - 14, my, 1, f.on ? '#ffffff' : C.dim, 6);
}

/* a number with - and + at its sides: on = -1 or 1 while the controller is on one of them */
function stepper(cv, x, y, w, h, value, unit, on) {
    frame(cv, x, y, w, h, false);
    [-1, 1].forEach((d) => {
        const bx = d < 0 ? x : x + w - 52;
        if (on === d) frame(cv, bx, y, 52, h, true);
        sign(cv, bx + 26, y + h / 2, d > 0, C.text);
    });
    const vw = cv.textWidth(String(value), 25, { font: 'bold', literal: true }), uw = unit ? cv.textWidth(unit, 19, { font: 'label', literal: true }) + 6 : 0;
    const vx = x + (w - vw - uw) / 2;
    text(cv, value, vx, y + h / 2 + 9, 25, C.text, { bold: true });
    if (unit) text(cv, unit, vx + vw + 6, y + h / 2 + 8, 19, C.dim);
}

function pill(cv, x, y, w, h, s, on) {
    cv.roundRect(x, y, w, h, h / 2, on ? C.sel : [255, 255, 255, 16]);
    if (!on) cv.strokeRoundRect(x, y, w, h, h / 2, 1.5, [255, 255, 255, 80]);
    text(cv, s, x + w / 2, y + h / 2 + 7.5, 22, C.text, { a: 'center', bold: true, max: w - 28 });
}

/**
 * The list of a setting's values over the page (the kit's sheet and its scrolling rows). values: [[value, label]];
 * done(value) runs once the sheet is closed, with the value chosen (nothing chosen: it does not run).
 */
function choiceSheet(title, values, current, done) {
    const key = 'choice', TOP = 46;
    delete list.scroll[key];
    const at = values.findIndex((v) => v[0] === current);
    let chosen = null;
    return {
        focus: Math.max(0, at), controller: false,
        draw(r, th) {
            r.clear(th.bg);
            text(r, title, 44, TOP + 40, 32, C.text, { bold: true, max: 1300 });
            const bx = 1410, targets = [{ x: bx - 10, y: TOP + 2, w: 170, h: 58, act: () => 'close' }];
            kitPill(r, th, bx, TOP + 8, 150, 46, tr('Назад', 'Back'), this.controller && this.focus === -1);
            list(r, th, key, values.map((v) => ({ label: v[1], kind: 'radio', on: v[0] === current })), this.focus, TOP + 74, this.controller)
                .forEach((q) => targets.push(Object.assign(q, { act: () => { this.focus = q.i; return this.choose(); } })));
            return targets;
        },
        top() { return this.focus === -1; },
        scroll(dy) { const st = list.scroll[key]; if (st) { st.y += dy; st.drag = true; } },
        release() { const st = list.scroll[key]; if (st) st.drag = false; },
        move(d) { this.controller = true; this.focus = Math.max(-1, Math.min(values.length - 1, this.focus + d)); },
        choose() { chosen = values[this.focus]; return 'close'; },
        press() { return this.focus === -1 ? 'close' : this.choose(); },
        back() { return 'close'; },
        onClose() { if (chosen && chosen[0] !== current) done(chosen[0]); },
    };
}

/* a slider's line: v of 0..1 */
function bar(cv, x, y, w, h, v, on) {
    cv.roundRect(x, y, w, h, h / 2, C.track);
    if (v > 0) cv.roundRect(x, y, Math.max(h, w * v), h, h / 2, C.red);
    cv.circle(x + w * v, y + h / 2, h * 1.5, '#ffffff');
    if (on) cv.arc(x + w * v, y + h / 2, h * 1.5 + 3, h * 1.5 + 7, 0, 360, C.light);
}

/**
 * A slider over the page: the knob turns it, a finger drags it or taps on its line; each step is set at once (set(value)), so it can
 * be tried out. o: { title, low, high (its ends' names), steps (numbers, in order), get(), set(v), text(v) -> lines under it, note() -> [line, lit] }.
 * touch(phase, x, y): the page's finger (pages.js hands it over: the kit has up and down moves only for a sheet). -> was it the slider's
 */
function sliderSheet(o) {
    const X = 150, W = 1300, Y = 250, n = o.steps.length - 1;
    let head = false, ctl = false, drag = false;
    const at = () => { const v = o.get(); let b = 0; o.steps.forEach((s, i) => { if (Math.abs(s - v) < Math.abs(o.steps[b] - v)) b = i; }); return b; };
    const put = (i) => { const k = Math.max(0, Math.min(n, i)); if (o.steps[k] !== o.get()) o.set(o.steps[k]); };
    return {
        draw(r, th) {
            r.clear(th.bg);
            text(r, o.title, 44, 86, 32, C.text, { bold: true, max: 1300 });
            kitPill(r, th, 1410, 54, 150, 46, tr('Назад', 'Back'), ctl && head);
            const v = o.get();
            text(r, v + ' %', 800, 190, 64, C.text, { a: 'center', bold: true });
            bar(r, X, Y, W, 14, at() / n, ctl && !head);
            text(r, o.low, X, Y + 62, 22, C.dim);
            text(r, o.high, X + W, Y + 62, 22, C.dim, { a: 'right' });
            o.text(v).forEach((s, i) => text(r, s, 800, 366 + i * 32, 23, C.dim, { a: 'center', max: 1300 }));
            const q = o.note();
            if (q) text(r, q[0], 800, 466, 30, q[1] ? C.ok : C.text, { a: 'center', bold: true });
            return [{ x: 1400, y: 48, w: 170, h: 58, act: () => 'close' }];
        },
        touch(phase, x, y) {
            if (phase === 1) drag = y > Y - 60 && y < Y + 70 && x > X - 60 && x < X + W + 60;
            if (!drag) return false;
            put(Math.round((x - X) / W * n));
            if (phase === 3) drag = false;
            return true;
        },
        top: () => false,
        move(d) { ctl = true; if (head) { if (d < 0) head = false; } else put(at() + d); },
        press: () => 'close', back: () => 'close', onClose() {},
    };
}

module.exports = { bar, sliderSheet, C, text, panel, box, toggle, chevron, sign, frame, field, stepper, pill, choiceSheet };
