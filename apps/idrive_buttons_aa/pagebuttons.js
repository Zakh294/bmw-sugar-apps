'use strict';
/*
 * pagebuttons.js - the page "Buttons": the car's controller drawn with its buttons, a field for each press and hold with a line to its
 * button, and at the right what they share. After shakhid's pagebuttons.js (shakhid/idrive7-apps, MIT): the picture is theirs, with BACK
 * and OPTION added.
 */
const G = require('./kit/gauges');
const D = require('./draw');
const { tr } = require('./view');

const C = D.C, OR = '#ff7350', CX = 564, K = 0.9;
const LX = 324, LY = 108, LW = 480, LH = 400;             // the picture's layer
const sx = (x) => CX + (x - 512) * K, sy = (y) => 120 + (y - 98) * K;
const mix = (a, b, f) => a.map((v, i) => Math.round(v + (b[i] - v) * f));

/* the plate's left and right edge at height y (its own units: 432 wide at the top) */
function edges(y) {
    if (y < 118) { const q = 0.25 - (118 - y) / 52; if (q <= 0) return null; const s = Math.sqrt(q); return [296 + 432 * (0.5 - s), 296 + 432 * (0.5 + s)]; }
    if (y <= 138) { const f = (y - 118) / 20, d = 18 * Math.sqrt(f); return [296 - d, 728 + d]; }
    if (y <= 262) { const d = 22 * (y - 138) / 124; return [278 - d, 746 + d]; }
    const q = (300 - y) / 38;
    if (q <= 0) return null;
    const s = 256 * Math.sqrt(q);
    return [512 - s, 512 + s];
}
/* the plate between y0 and y1 (and x0 and x1), in rows; ox, oy: the layer's place */
function plate(cv, y0, y1, x0, x1, color, ox, oy) {
    const step = 3;
    for (let y = y0; y < y1; y += step) {
        const e = Math.min(y1, y + step), a = edges(y) || edges(y + 1.5), b = edges(e) || edges(e - 1.5) || a;
        if (!a) continue;
        const cl = (v) => Math.max(x0, Math.min(x1, v)), over = y + step < y1 ? 1 : 0;       // each row reaches under the next: no seams
        cv.quad([[sx(cl(a[0])) - ox, sy(y) - oy], [sx(cl(a[1])) - ox, sy(y) - oy], [sx(cl(b[1])) - ox, sy(e) + over - oy], [sx(cl(b[0])) - ox, sy(e) + over - oy]], color((y - 105) / 195));
    }
}
function controller(cv, sel) {
    const ox = LX, oy = LY, X = (x) => sx(x) - ox, Y = (y) => sy(y) - oy;
    const A = [62, 69, 81], B = [31, 35, 44], E = [13, 15, 20];
    plate(cv, 105, 300, 0, 1024, (f) => (f < 0.12 ? mix(A, B, f / 0.12) : mix(B, E, (f - 0.12) / 0.88)), ox, oy);
    const part = { media: [105, 189, 0, 447], com: [190, 300, 0, 447], map: [105, 189, 578, 1024], nav: [190, 300, 578, 1024], menu: [105, 300, 456, 568] }[sel];
    if (part) plate(cv, part[0], part[1], part[2], part[3], () => [204, 37, 41], ox, oy);
    cv.fillRect(X(270), Y(188.5), 177 * K, 2.2, '#000000');
    cv.fillRect(X(578), Y(188.5), 176 * K, 2.2, '#000000');
    // the two chrome strips beside MENU
    [[448, 442], [569, 575]].forEach((q) => [[0, 2.4, '#59606d'], [2.2, 5, '#e8edf4'], [4.8, 7.4, '#717988']].forEach((s) =>
        cv.quad([[X(q[0] + s[0]), Y(106)], [X(q[0] + s[1]), Y(106)], [X(q[1] + s[1]), Y(297)], [X(q[1] + s[0]), Y(297)]], s[2])));
    [['media', 366, 162, 'MEDIA'], ['com', 352, 232, 'COM'], ['menu', 512, 176, 'MENU'], ['map', 658, 162, 'MAP'], ['nav', 674, 232, 'NAV']].forEach((q) =>
        cv.text(q[3], X(q[1]), Y(q[2]), 26, q[0] === sel ? '#ffffff' : OR, { align: 'center', font: 'bold', spacing: 1, literal: true }));
    // BACK and OPTION beside the knob
    [['BACK', 512 - 186, ''], ['OPTION', 512 + 186, 'option']].forEach((q) => {
        const on = sel && sel === q[2];
        cv.roundRect(X(q[1] - 56), Y(282), 112 * K, 34 * K, 11, on ? [204, 37, 41] : mix(B, E, 0.3));
        cv.strokeRoundRect(X(q[1] - 56), Y(282), 112 * K, 34 * K, 11, 1.2, '#59606d');
        cv.text(q[0], X(q[1]), Y(306), 19, on ? '#ffffff' : OR, { align: 'center', font: 'bold', spacing: 1, literal: true });
    });
    // the knob
    const cx = X(512), cy = Y(379), R = 113 * K;
    cv.circle(cx, cy, R + 18, '#07090c');
    cv.arc(cx, cy, R + 7, R + 16, 0, 360, '#4a515d');
    for (let i = 0; i < 60; i++) {                          // chrome: light on top, dark at the sides, a glint at the bottom
        const a = i * Math.PI / 30, b = a + Math.PI / 30 + 0.012, up = Math.cos(a + Math.PI / 60), g = up > 0 ? mix([60, 66, 78], [213, 219, 228], up * up) : mix([60, 66, 78], [118, 126, 140], up * up);
        const at = (r, t) => [cx + r * Math.sin(t), cy - r * Math.cos(t)];
        cv.quad([at(R + 8, a), at(R + 15, a), at(R + 15, b), at(R + 8, b)], g);
    }
    for (let i = 5; i > 0; i--) cv.arc(cx, cy, R + 2 - i * 2.2, R + 3 + i * 2.2, 0, 360, [255, 115, 80, 20]);      // the light round it
    cv.arc(cx, cy, R, R + 4.5, 0, 360, OR);
    cv.circle(cx, cy, R - 2, '#14171d');
    for (let i = 0; i < 90; i++) {
        const a = i * Math.PI / 45;
        cv.line(cx + (R - 9) * Math.sin(a), cy - (R - 9) * Math.cos(a), cx + (R - 3) * Math.sin(a), cy - (R - 3) * Math.cos(a), 1.6, '#4b5361');
    }
    for (let r = R - 10, i = 0; r > 6; r -= 5, i++) cv.circle(cx, cy - i * 1.7, r, mix([15, 18, 24], [47, 53, 64], i * 5 / (R - 10)));
    [0, 90, 180, 270].forEach((a) => arrow(cv, cx + (R - 24) * Math.sin(a * Math.PI / 180), cy - (R - 24) * Math.cos(a * Math.PI / 180), a, 10));
}
/* the joystick's arrow: up at 0, then clockwise */
function arrow(cv, x, y, deg, s, c) {
    const a = deg * Math.PI / 180, at = (u, v) => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)];
    s = s || 9;
    const L = at(-s, s * 0.55), T = at(0, -s * 0.55), Rr = at(s, s * 0.55);
    cv.line(L[0], L[1], T[0], T[1], 4.5, c || OR);
    cv.line(T[0], T[1], Rr[0], Rr[1], 4.5, c || OR);
}
function lead(cv, pts) {
    cv.polyline(pts, 1.6, [255, 255, 255, 110]);
    const e = pts[pts.length - 1];
    cv.circle(e[0], e[1], 3.6, '#ffffff');
}

/* which button of the picture a setting belongs to */
const PART = { mediaPress: 'media', mediaHold: 'media', comPress: 'com', comHold: 'com', mapPress: 'map', mapHold: 'map', navPress: 'nav', navHold: 'nav', menuHold: 'menu', optionPress: 'option', optionHold: 'option' };

function draw(cv, p) {
    const L = 36, R = 810, W = 282, H = 46;
    D.panel(cv, 24, 44, 1080, 468, tr('Кнопки iDrive', 'iDrive buttons'));
    const foc = Object.keys(PART).find((k) => p.on(k)), part = foc ? PART[foc] : '';
    cv.blit(G.layer('ibaa-controller|' + part, LW, LH, (c) => controller(c, part), cv.textScale), LX, LY);
    const rl = p.armed() ? tr('Натисни ще раз', 'Press again') : tr('Усе як у BMW', 'All as BMW');
    D.pill(cv, 236, 56, 196, 42, rl, p.armed() || p.on('reset'));
    cv.target(236, 56, 196, 42, () => p.reset(), 'reset', 21);
    D.toggle(cv, 1022, 61, p.get('enabled') === true);
    cv.target(1012, 54, 84, 48, () => p.flip('enabled'), 'enabled', 20);
    const f = (key, x, y, w, label, icon) => {
        D.field(cv, { x, y, w, h: H, label, icon, value: p.short(key), none: p.get(key) === 'none' || p.get(key) === 'bmw', on: p.on(key) });
        cv.target(x, y, w, H, () => p.choose(key), key, 6);
    };
    const press = tr('натиск', 'press'), hold = tr('утрим.', 'hold');
    f('menuHold', CX - 116, 50, 232, hold);
    lead(cv, [[CX, 98], [CX, 144]]);
    const pair = (k, x, y) => { f(k + 'Press', x, y, W, press); f(k + 'Hold', x, y + H + 4, W, hold); };
    pair('media', L, 112); lead(cv, [[L + W, 160], [378, 160]]);
    pair('com', L, 222); lead(cv, [[L + W, 250], [366, 250]]);
    pair('map', R, 112); lead(cv, [[R, 160], [750, 160]]);
    pair('nav', R, 222); lead(cv, [[R, 250], [762, 250]]);
    pair('option', R, 332); lead(cv, [[R, 355], [790, 355], [764, 321]]);
    const arrowIcon = (deg, on) => (c, x, y) => arrow(c, x, y, deg, 9, on ? '#ffffff' : OR);
    D.text(cv, tr('Джойстик (утримати)', 'Joystick (held)'), L, 341, 20, C.dim);
    f('knobUp', L, 348, W, '', arrowIcon(0, p.on('knobUp')));
    f('knobLeft', L, 398, W, '', arrowIcon(270, p.on('knobLeft')));
    f('knobDown', L, 448, W, '', arrowIcon(180, p.on('knobDown')));
    f('knobRight', R, 448, W, '', arrowIcon(90, p.on('knobRight')));
    lead(cv, [[L + W, 421], [400, 421], [445, 373]]);
    lead(cv, [[R, 471], [728, 471], [683, 385]]);
    const x = 1116, w = 460;
    D.panel(cv, x, 44, w, 468, tr('Для всіх кнопок', 'For all buttons'));
    const st = p.status();
    [['holdMs', 'n', tr('Утримання кнопки', 'Holding a button')], ['knobMs', 'n', tr('Утримання джойстика', 'Holding the joystick')],
        ['windHold', 't', tr('Перемотування', 'Fast-forward'), tr('поки тримаєш кнопку треку', 'while a track button is held')],
        ['second', 't', tr('Друге натискання NAV / MAP', 'Second press of NAV / MAP'), tr('відкриває мапу BMW', 'opens BMW\'s map')],
        ['aaNone', 'c', tr('Телефона немає', 'No phone'), tr('замість Android Auto', 'instead of Android Auto')]].forEach((r, i) => {
        const y = 102 + i * 58, key = r[0];
        if (i) cv.fillRect(x + 18, y - 6.5, w - 36, 1, C.line);
        const room = r[1] === 't' ? w - 118 : r[1] === 'n' ? w - 250 : w - 288;
        D.text(cv, r[2], x + 18, y + (r[3] ? 21 : 31), 22, C.text, { max: room });
        if (r[3]) D.text(cv, r[3], x + 18, y + 43, 18, C.dim, { max: room });
        if (r[1] === 't') {
            D.toggle(cv, x + w - 82, y + 6, !!p.get(key));
            cv.target(x + 8, y - 3, w - 16, 52, () => p.flip(key), key, 8);
        } else if (r[1] === 'n') {
            D.stepper(cv, x + w - 218, y, 200, H, p.get(key), tr('мс', 'ms'), p.on(key + '-1') ? -1 : p.on(key + '1') ? 1 : 0);
            [-1, 1].forEach((d) => cv.target(d < 0 ? x + w - 218 : x + w - 70, y, 52, H, () => p.step(key, d), key + d, 6));
        } else f(key, x + w - 258, y, 240, '');
    });
    // what the car says, in two or three lines
    cv.fillRect(x + 18, 385, w - 36, 1, C.line);
    const line = (i, ok, s) => { cv.circle(x + 26, 408 + i * 32, 6, ok === true ? C.ok : ok === false ? C.red : C.warn); D.text(cv, s, x + 44, 415 + i * 32, 20, C.text, { max: w - 62 }); };
    line(0, st.phone, st.phone === true ? tr('Android Auto: телефон під\'єднано', 'Android Auto: phone connected') : st.phone === false ? tr('Android Auto: телефона немає', 'Android Auto: no phone') : tr('Android Auto: машина ще не відповіла', 'Android Auto: no answer from the car yet'));
    line(1, st.service === 'own' ? true : st.service ? null : false, st.service === 'own' ? tr('Служба кнопок працює', 'The button service works')
        : st.service ? tr('Служба від старої програми: без OPTION', 'The original\'s service: not for OPTION') : tr('Служби немає: меню BMW блимне', 'No service: BMW\'s menu flashes first'));
    if (st.rival) line(2, false, tr('Працює і стара iDrive Buttons: видали її', 'The original iDrive Buttons runs too: remove it'));
}

module.exports = { draw, PART, arrow };
