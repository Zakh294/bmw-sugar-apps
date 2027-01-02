'use strict';
/*
 * pagesettings.js - the page "Settings": Android Auto (what the car says, teaching its screen), the log, the language. The buttons and
 * the touchpad have pages of their own; every setting is also in the car's own menu (the screen MENU).
 */
const D = require('./draw');
const { tr } = require('./view');

const C = D.C, X = 428, W = 1148;
const SECTIONS = [
    { id: 'aa', name: () => 'Android Auto', sub: (p) => { const s = p.status(); return s.phone === true ? tr('телефон під\'єднано', 'phone connected') : s.phone === false ? tr('телефона немає', 'no phone') : tr('машина ще не відповіла', 'no answer yet'); } },
    { id: 'log', name: () => tr('Лог', 'Log'), sub: () => tr('події, на телефон', 'events, to your phone') },
    { id: 'about', name: () => tr('Мова і версія', 'Language and version'), sub: (p) => p.name('language') + ', ' + p.version },
];

function row(cv, p, i, label, sub) {
    const y = 98 + i * 64;
    if (i) cv.fillRect(X + 18, y, W - 36, 1, C.line);
    D.text(cv, label, X + 18, y + (sub ? 30 : 40), 24, C.text, { max: W - 560 });
    if (sub) D.text(cv, sub, X + 18, y + 54, 18, C.dim, { max: W - 560 });
    return y + 9;
}
function button(cv, p, key, y, text, run, on) {
    const bw = 480, bx = X + W - 18 - bw;
    D.pill(cv, bx, y, bw, 46, text, on || p.on(key));
    cv.target(bx, y, bw, 46, run, key, 23);
}
function field(cv, p, key, y) {
    const bw = 480, bx = X + W - 18 - bw;
    D.field(cv, { x: bx, y, w: bw, h: 46, value: p.name(key), none: p.get(key) === 'none', on: p.on(key), size: 23 });
    cv.target(bx, y, bw, 46, () => p.choose(key), key, 6);
}
function drawAa(cv, p) {
    const s = p.status(), val = (y, t, c) => D.text(cv, t, X + W - 18, y + 30, 23, c || C.dim, { a: 'right', max: 520 });
    D.panel(cv, X, 44, W, 468, 'Android Auto');
    val(row(cv, p, 0, tr('Телефон', 'Phone')), SECTIONS[0].sub(p), s.phone === true ? C.ok : C.dim);
    const l = s.aaLast;
    val(row(cv, p, 1, tr('Остання спроба відкрити', 'The last try to open it')), !l ? tr('ще не було', 'none yet') : l.ok ? (l.by === 'number' ? tr('вдалась, за номером екрана', 'worked, by its screen') : tr('вдалась', 'worked')) : tr('машина відмовила: ', 'refused: ') + l.why, !l ? C.dim : l.ok ? C.ok : C.redText);
    button(cv, p, 'try', row(cv, p, 2, tr('Відкрити зараз', 'Open it now'), tr('перевірка без кнопки', 'a test without a button')), tr('Відкрити Android Auto', 'Open Android Auto'), () => p.tryAa());
    button(cv, p, 'teach', row(cv, p, 3, tr('Не відкривається?', 'It does not open?'),
        s.aaScreen ? tr('екран уже відомий: ', 'its screen is known: ') + s.aaScreen : tr('натисни й сам відкрий Android Auto: запам\'ятаю екран', 'press, then open Android Auto by hand: it is remembered')),
    s.teaching ? tr('Відкрий Android Auto...', 'Open Android Auto...') : tr('Показати екран', 'Show me its screen'), () => p.teach(), s.teaching);
    field(cv, p, 'aaNone', row(cv, p, 4, tr('Телефон не під\'єднано', 'No phone connected'), tr('що відкрити замість Android Auto', 'what opens instead of Android Auto')));
}
function drawAbout(cv, p) {
    D.panel(cv, X, 44, W, 468, SECTIONS[2].name());
    field(cv, p, 'language', row(cv, p, 0, tr('Мова', 'Language')));
    const val = (y, t) => D.text(cv, t, X + W - 18, y + 30, 23, C.dim, { a: 'right' });
    val(row(cv, p, 1, tr('Версія', 'Version')), p.version);
    val(row(cv, p, 2, 'GitHub'), 'github.com/Zakh294/bmw-sugar-apps');
    val(row(cv, p, 3, tr('Основа: iDrive Buttons, автор shakhid (MIT)', 'Based on iDrive Buttons by shakhid (MIT)')), 'github.com/shakhid/idrive7-apps');
}
function draw(cv, p) {
    const cur = SECTIONS.find((s) => s.id === p.section()) || SECTIONS[0], dy = 77;
    D.box(cv, 24, 44, 392, 468);
    SECTIONS.forEach((s, i) => {
        const y = 48 + i * dy, on = s === cur;
        if (on) { cv.fillRect(24, y, 392, dy - 3, [239, 43, 45, 56]); cv.fillRect(24, y, 5, dy - 3, '#ef2b2d'); }
        D.text(cv, s.name(), 48, y + dy * 0.43, 25, on ? '#ffffff' : '#c3cad4', { bold: on, max: 350 });
        D.text(cv, s.sub(p), 48, y + dy * 0.78, 19, C.dim, { max: 350 });
        cv.target(28, y + 2, 384, dy - 7, () => p.open(s.id), 'sec:' + s.id, 8);
    });
    if (cur.id === 'log') p.log.draw(cv, p); else if (cur.id === 'about') drawAbout(cv, p); else drawAa(cv, p);
}

module.exports = { draw, SECTIONS };
