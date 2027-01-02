'use strict';
/*
 * pages.js - the drawn screen: the tabs "Buttons", "Touchpad" and "Settings", worked by touch and by the iDrive controller. Every value is
 * a setting of app.json, the same one in the car's own menu (the screen MENU, which is what is left without the GPU renderer).
 * screen.js loads this when the screen opens and throws it away when it is closed. After shakhid's pages.js (shakhid/idrive7-apps, MIT).
 */
const G = require('./kit/gauges');
const D = require('./draw');
const L = require('./labels');
const { tr } = require('./view');

const ARM_MS = 5000, TABS = ['buttons', 'pad', 'settings'];
const NAMES = { buttons: () => tr('Кнопки', 'Buttons'), pad: () => tr('Сенсор', 'Touchpad'), settings: () => tr('Налаштування', 'Settings') };
const NOTHING = { on: false, phone: null, service: '', rival: false, pad: false, padMode: null, padOurs: false, padSeen: false, gesture: null, aaLast: null, aaScreen: null, teaching: false };

/* o: { ctx, state { tab, section } (kept from one opening to the next), later() (draw again), engine, logFile, service() -> lines of the service's log } */
function createPages(o) {
    const { ctx, state, later, engine } = o, settings = ctx.settings, d = ctx.display;
    const item = (key) => ctx.spec.settings.find((s) => s.key === key);
    if (TABS.indexOf(state.tab) < 0) state.tab = TABS[0];
    let armed = null, off = null, again = null;
    const logPage = require('./pagelog').createLogPage({ file: o.logFile, name: ctx.spec.id + ' ' + ctx.spec.version, service: o.service });
    const own = () => typeof d.own === 'function' && d.own();
    const p = {
        version: ctx.spec.version, log: logPage,
        status: () => (engine ? engine.status() : NOTHING),
        get: (key) => settings.get(key),
        name: (key) => L.value(item(key), settings.get(key)), short: (key) => L.value(item(key), settings.get(key), true),
        /* is the controller on this field? (the kit moves it, display.js) */
        on: (key) => own() && !d.sheet && d.focusKey === 'tgt:' + key,
        flip: (key) => settings.set(key, !settings.get(key)),
        step(key, by) {
            const v = item(key).options, i = v.findIndex((q) => q[0] === settings.get(key)), n = v[Math.max(0, Math.min(v.length - 1, i + by))];
            if (n && n[0] !== settings.get(key)) settings.set(key, n[0]);
        },
        choose(key) {
            const s = item(key), sheet = D.choiceSheet(L.label(s), s.options.map((v) => [v[0], L.value(s, v[0])]), settings.get(key), (v) => settings.set(key, v));
            if (!d.openSheet(sheet)) { ctx.log.warn('pages: no list without the renderer, the menu instead'); ctx.ui.open('MENU'); }
        },
        /* a number: its slider. Dragging needs the finger's x, which the kit keeps to itself for a sheet: taken on the way while it is open */
        slide(key, q) {
            const s = item(key), sheet = D.sliderSheet(Object.assign({ title: L.label(s), steps: s.steps, get: () => settings.get(key), set: (v) => settings.set(key, v) }, q));
            if (!d.openSheet(sheet)) { ctx.log.warn('pages: no slider without the renderer, the menu instead'); ctx.ui.open('MENU'); return; }
            if (typeof d._touch !== 'function') return;
            const mine = function (phase, x, y) { return d.sheet === sheet && sheet.touch(phase, x, y) ? undefined : Object.getPrototypeOf(d)._touch.call(d, phase, x, y); };
            d._touch = mine;
            sheet.onClose = () => { if (d._touch === mine) delete d._touch; };
        },
        section: () => state.section,
        open(id) { state.section = id; if (id === 'log') logPage.open(); later(); },
        armed: () => !!armed,
        /* the first press asks, a second one within 5 s resets */
        reset() {
            if (armed) { clearTimeout(armed); armed = null; if (engine) engine.reset(); } else armed = setTimeout(() => { armed = null; later(); }, ARM_MS);
            later();
        },
        teach() { if (engine) engine.teach(); later(); },
        tryAa() { if (engine) engine.openAa(); [600, 2500, 4500].forEach((ms) => setTimeout(later, ms)); },
        paint: () => later(),
    };
    const logShown = () => state.tab === 'settings' && state.section === 'log';
    return {
        helpers: p, log: logPage, tabs: () => TABS,
        go(key) { state.tab = key; if (logShown()) logPage.open(); },
        open() {
            if (logShown()) logPage.open();
            // a gesture lights up on the pad's page, and goes out again
            if (engine && !off) off = engine.onGesture(() => { if (state.tab !== 'pad') return; later(); if (again) clearTimeout(again); again = setTimeout(later, 1600); });
        },
        close() { if (off) { off(); off = null; } if (again) { clearTimeout(again); again = null; } if (armed) { clearTimeout(armed); armed = null; } },
        draw(cv) {
            const th = ctx.theme();
            cv.clear(th.bg);
            // (required here, by its name: loaded when the page is opened first)
            if (state.tab === 'buttons') require('./pagebuttons').draw(cv, p);
            else if (state.tab === 'pad') require('./pagepad').draw(cv, p);
            else require('./pagesettings').draw(cv, p);
            G.frame(cv, th, TABS.map((k) => NAMES[k]()), TABS.indexOf(state.tab), settings.get('enabled') !== false ? [] : [{ text: tr('ВИМКНЕНО', 'OFF'), color: D.C.dim }]);
        },
        tap() { /* every field is a target of the kit */ },
        scroll: (dy) => logShown() && logPage.scroll(dy),
        setting() { /* drawn again by screen.js */ },
    };
}

module.exports = { createPages, TABS };
