'use strict';
/*
 * pagepad.js - the page "Touchpad": the pad drawn with the five gestures, a field for each, and at the right the switch, the sensitivity
 * and the last gesture the app has understood (to try the pad out).
 */
const D = require('./draw');
const { arrow } = require('./pagebuttons');
const { tr } = require('./view');
const { lengthFor } = require('./touchpad');

const C = D.C, OR = '#ff7350';
const NAMES = { up: ['вгору', 'up'], down: ['вниз', 'down'], left: ['вліво', 'left'], right: ['вправо', 'right'], double: ['подвійний тап', 'double tap'] };
const KEY = { up: 'padUp', down: 'padDown', left: 'padLeft', right: 'padRight', double: 'padDouble' };

function draw(cv, p) {
    const st = p.status(), cx = 564, cy = 292, R = 128, W = 300, H = 50, on = st.pad;
    D.panel(cv, 24, 44, 1080, 468, tr('Сенсор на шайбі', 'The knob\'s touchpad'));
    const fresh = st.gesture && Date.now() - st.gesture.at < 1500 ? st.gesture.g : null;
    const lit = (g) => fresh === g || p.on(KEY[g]);
    cv.circle(cx, cy, R + 16, '#07090c');
    cv.arc(cx, cy, R + 6, R + 14, 0, 360, '#4a515d');
    cv.arc(cx, cy, R, R + 4, 0, 360, on ? OR : C.track);
    cv.circle(cx, cy, R - 3, '#14171d');
    [['up', 0, -1, 0], ['right', 1, 0, 90], ['down', 0, 1, 180], ['left', -1, 0, 270]].forEach((q) => {
        const c = lit(q[0]) ? '#ffffff' : on ? OR : C.dim;
        [62, 80, 98].forEach((r, i) => arrow(cv, cx + q[1] * r, cy + q[2] * r, q[3], 8 + i * 2, c));
    });
    const dc = lit('double') ? '#ffffff' : on ? OR : C.dim;
    cv.circle(cx, cy, 11, dc);
    cv.arc(cx, cy, 20, 24, 0, 360, dc);
    const f = (g, x, y) => {
        const key = KEY[g];
        D.text(cv, tr(NAMES[g][0], NAMES[g][1]).replace(/^./, (c) => c.toUpperCase()), x, y - 9, 20, C.dim);
        D.field(cv, { x, y, w: W, h: H, value: p.short(key), none: p.get(key) === 'none', on: p.on(key) });
        cv.target(x, y, W, H, () => p.choose(key), key, 6);
    };
    const ln = (pts) => cv.polyline(pts, 1.6, [255, 255, 255, 110]);
    f('up', cx - W / 2, 78); ln([[cx, 128], [cx, cy - R - 16]]);
    f('left', 50, cy - 25); ln([[50 + W, cy], [cx - R - 16, cy]]);
    f('right', 778, cy - 25); ln([[778, cy], [cx + R + 16, cy]]);
    f('down', cx - W / 2, 458); ln([[cx, 430], [cx, cy + R + 16]]);
    f('double', 778, 366); ln([[778, 391], [724, 391], [cx + 22, cy + 16]]);
    D.text(cv, tr('Ще раз, коли Android Auto на екрані', 'Again, with Android Auto in front'), 778, 441, 20, C.dim, { max: W });
    D.field(cv, { x: 778, y: 450, w: W, h: H, value: p.short('aaAgain'), none: p.get('aaAgain') === 'none', on: p.on('aaAgain') });
    cv.target(778, 450, W, H, () => p.choose('aaAgain'), 'aaAgain', 6);
    D.text(cv, tr('Тягнеш палець далі: гучність міняється', 'Swipe on, and the volume goes on:'), 50, 430, 19, C.dim, { max: 356 });
    D.text(cv, tr('ще на крок кожні 4 мм.', 'one more step each 4 mm.'), 50, 456, 19, C.dim, { max: 356 });
    const x = 1116, w = 460;
    D.panel(cv, x, 44, w, 468, tr('Налаштування сенсора', 'Touchpad settings'));
    D.text(cv, tr('Жести увімкнено', 'Gestures on'), x + 18, 138, 24, C.text);
    D.toggle(cv, x + w - 82, 112, p.get('pad') === true);
    cv.target(x + 8, 102, w - 16, 54, () => p.flip('pad'), 'pad', 8);
    cv.fillRect(x + 18, 164, w - 36, 1, C.line);
    const sl = p.on('padSens'), sens = p.get('padSens');
    D.text(cv, tr('Чутливість', 'Sensitivity'), x + 18, 204, 24, C.text);
    D.frame(cv, x + w - 292, 173, 274, H, sl);
    D.bar(cv, x + w - 276, 193, 150, 10, sens / 100);
    D.text(cv, sens + ' %', x + w - 32, 206, 23, C.text, { a: 'right', bold: true });
    cv.target(x + w - 292, 173, 274, H, () => p.slide('padSens', {
        low: tr('довгий свайп', 'a long swipe'), high: tr('короткий свайп', 'a short swipe'),
        text: (v) => [tr('Свайп рахується від ', 'A swipe counts from ') + Math.round(lengthFor(v) / 10.5) + tr(' мм на сенсорі.', ' mm on the touchpad.'), tr('Крути шайбу або тягни пальцем, і тут же спробуй свайп.', 'Turn the knob or drag with a finger, then try a swipe right here.')],
        note: () => { const q = p.status().gesture; return [tr('Останній жест: ', 'Last gesture: ') + (q ? tr(NAMES[q.g][0], NAMES[q.g][1]) : '-'), !!q && Date.now() - q.at < 1500]; },
    }), 'padSens', 6);
    cv.fillRect(x + 18, 232, w - 36, 1, C.line);
    const ok = on && st.padMode === 3 && st.padOurs;
    cv.circle(x + 27, 262, 7, ok ? C.ok : on ? C.warn : C.dim);
    D.text(cv, !on ? tr('Вимкнено', 'Off') : ok ? tr('Сенсор слухає', 'The touchpad listens') : !st.padSeen ? tr('Сенсор ще не відповів', 'No answer from the touchpad yet')
        : !st.padOurs ? tr('Зайнятий: пишуть літери або DeX', 'In use: letters or DeX') : tr('BMW вимкнула його, прошу ще раз', 'BMW turned it off, asking again'), x + 46, 270, 22, C.text, { max: w - 64 });
    D.text(cv, tr('Останній жест', 'Last gesture'), x + 18, 330, 20, C.dim);
    D.text(cv, st.gesture ? tr(NAMES[st.gesture.g][0], NAMES[st.gesture.g][1]) : '-', x + 18, 376, 40, fresh ? C.ok : C.text, { bold: true, max: w - 36 });
    [tr('Спробуй жести просто тут: їхні дії', 'Try the gestures here: their actions'), tr('теж спрацюють. Поки крутиш шайбу,', 'work too. While you turn the knob'), tr('жести мовчать.', 'there are none.')]
        .forEach((s, i) => D.text(cv, s, x + 18, 430 + i * 28, 20, C.dim, { max: w - 36 }));
}

module.exports = { draw };
