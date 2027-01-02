'use strict';
/**
 * The drawn screen of iDrive Buttons AA on a PC: the built app's own main.js in the kit's stubbed head unit, with a made-up engine.
 * Every page is drawn in both languages and every field on it is pressed. With a folder given the pictures are kept there.
 *   python3 kit/tools/build.py --preview-only idrive_buttons_aa && node test/idrive_buttons_aa/pages.js [folder]
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..'), STAGE = path.join(ROOT, 'dist', 'idrive_buttons_aa');
if (!fs.existsSync(STAGE)) { console.error('build first: python3 kit/tools/build.py --preview-only idrive_buttons_aa'); process.exit(2); }
const keep = process.argv[2] && path.resolve(process.argv[2]), out = fs.mkdtempSync(path.join(os.tmpdir(), 'ibaa-'));
if (keep && !fs.existsSync(keep)) fs.mkdirSync(keep);
const { headUnit } = require(path.join(ROOT, 'kit', 'tools', 'hu-stub'));

const now = '2027-01-02T10:33:0';
fs.writeFileSync(path.join(out, 'idrive_buttons_aa.log'), [now + '1.000Z INFO start 0.1.0: reason AUTOSTART, the head unit is up 31 s', now + '2.000Z INFO Android Auto request takes: appModule { AndroidAuto, AndroidAutoMedia }', now + '5.000Z INFO press nav: aa', now + '6.000Z WARN screen mobile failed: E_NOT_ALLOWED: ' + 'long '.repeat(40), now + '7.000Z INFO click BTN_PAGE'].join('\n') + '\n');
let status = { on: true, phone: true, aaScreen: 1234, aaLast: { ok: true, by: 'request' }, teaching: false, service: 'own', rival: false, pad: true, padMode: 3, padOurs: true, padSeen: true, gesture: { g: 'up', at: Date.now() + 1e6 } };
const called = {}, count = (k) => () => { called[k] = (called[k] || 0) + 1; return Promise.resolve(); };
const engine = { status: () => status, reset: count('reset'), teach: count('teach'), openAa: count('openAa'), onGesture: () => count('off') };
const frames = [], clicks = {}, visible = [];
const hu = headUnit(STAGE, { dataDir: out, fresh: true, sets: {}, image: async (n, cv) => { frames.push(cv); } });
hu.ui.isVisible = (n) => n === 'MAIN';
hu.ui.onVisible = (fn) => { visible.push(fn); };
hu.ui.onClick = (n, fn) => { clicks[n] = fn; };
hu.ctx.background = { engine };
const canvas = hu.ctx.canvas;
const { Canvas } = require(path.join(STAGE, 'source', 'javascript', 'kit', 'canvas'));
let sheets = 0, sliders = 0;
hu.display.openSheet = (s) => {
    sheets++;
    const cv = new Canvas(1600, 520);
    cv.clip = cv.noclip = () => cv;                                          // (the renderer's own)
    const t = s.draw(cv, hu.ctx.theme());
    if (s.touch) {                                                           // the slider: a tap, a finger drawn along it, the knob
        sheets--; sliders++; const v = () => hu.ctx.settings.get('padSens');
        if (keep) fs.writeFileSync(path.join(keep, 'slider_' + hu.ctx.settings.get('language') + '.png'), cv.png());
        assert(!s.touch(1, 800, 480) && !s.touch(2, 900, 255), 'beside it'); assert(s.touch(1, 800, 255)); assert.strictEqual(v(), 50); s.touch(2, 1123, 300); assert.strictEqual(v(), 75); s.touch(3, 1600, 255); assert.strictEqual(v(), 100);
        s.move(1); assert.strictEqual(v(), 100); s.move(-1); assert.strictEqual(v(), 95); s.draw(cv, hu.ctx.theme()); assert.strictEqual(s.press(), 'close'); s.onClose(); hu.ctx.settings.set('padSens', 50);
        return true;
    }
    assert(t.length > 2 && t[0].act() === 'close', 'the list has its rows and the way back');
    if (keep && sheets === 1) fs.writeFileSync(path.join(keep, 'list.png'), cv.png());
    s.move(1); assert.strictEqual(s.press(), 'close'); s.onClose();
    return true;
};
// the fields a page declares (the kit's canvas keeps none without the renderer)
let fields = [];
hu.ctx.canvas = (w, h) => { const cv = canvas(w, h); fields = []; cv.target = (x, y, W, H, fn, key) => { assert(x >= 0 && y >= 0 && x + W <= w && y + H <= h, 'field off the page: ' + key); assert(!fields.some((f) => f.key === key), 'two fields ' + key); fields.push({ x, y, W, H, fn, key }); }; return cv; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f) => { for (let i = 0; i < 400 && !f(); i++) await wait(10); assert(f(), 'no frame came'); };
const shot = async (name) => { const n = frames.length; pages().helpers.paint(); await until(() => frames.length > n); const png = frames[frames.length - 1].png(); assert(png.length > 5000, name); if (keep) fs.writeFileSync(path.join(keep, name + '.png'), png); };
let view = null;
const pages = () => view;
(async () => {
    const S = path.join(STAGE, 'source', 'javascript');
    const mod = require(path.join(S, 'pages.js')), make = mod.createPages;   // the instance screen.js will load
    mod.createPages = (o) => { view = make(o); return view; };
    hu.start();
    await until(() => view);
    const set = hu.ctx.settings;
    for (const lang of ['uk', 'en']) {
        set.set('language', lang);
        for (const tab of ['buttons', 'pad', 'settings']) {
            view.go(tab);
            for (const sec of tab === 'settings' ? ['aa', 'log', 'about'] : ['']) {
                if (sec) view.helpers.open(sec);
                await shot(lang + '-' + tab + (sec && '-' + sec));
                // no two fields share a point
                fields.forEach((a, i) => fields.slice(i + 1).forEach((b) => assert(a.x + a.W <= b.x || b.x + b.W <= a.x || a.y + a.H <= b.y || b.y + b.H <= a.y, tab + ': ' + a.key + ' over ' + b.key)));
                if (lang === 'uk' && tab === 'pad') fields.find((f) => f.key === 'padSens').fn();
                if (lang === 'en') for (const f of fields.slice()) if (!/^sec:/.test(f.key)) { f.fn(); if (sec === 'log') view.log.draw(hu.ctx.canvas(1600, 520), view.helpers); }
                if (sec === 'log' && lang === 'en') { view.log.open(); await wait(5); }
            }
        }
        // the longest words, and everything wrong at once
        set.set('language', lang); set.set('enabled', true); set.set('pad', true);
        hu.ctx.spec.settings.forEach((s) => { if (s.type === 'choice' && s.key !== 'language') set.set(s.key, s.options.map((x) => x[0]).sort((a, b) => String(s.options.find((x) => x[0] === b)[1]).length - String(s.options.find((x) => x[0] === a)[1]).length)[0]); });
        const good = status;
        status = Object.assign({}, good, { phone: null, service: '', rival: true, padOurs: false, gesture: null, aaLast: { ok: false, why: 'E_NOT_ALLOWED_IN_THIS_STATE' }, aaScreen: null });
        for (const tab of ['buttons', 'pad', 'settings']) { view.go(tab); if (tab === 'settings') view.helpers.open('aa'); await shot(lang + '-long-' + tab); }
        status = good;
        hu.ctx.spec.settings.forEach((s) => { if (s.key !== 'language') set.set(s.key, s.default); });
    }
    assert(sheets === 24 && sliders === 2, 'lists opened: ' + sheets + ', sliders ' + sliders);
    assert(called.reset === undefined, 'one press on the reset only asks');
    assert(called.teach === 1 && called.openAa === 1);
    // the QR codes of the log
    view.go('settings'); view.helpers.open('log'); await shot('log'); fields.find((f) => f.key === 'log:qr').fn(); await shot('log-qr');
    visible[0]('MAIN', false);
    assert(called.off >= 1, 'the gesture listener is let go');
    console.log('pages ok: ' + frames.length + ' frames, ' + sheets + ' lists');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
