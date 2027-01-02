'use strict';
/*
 * idrive_buttons_aa - "iDrive Buttons AA": the iDrive controller's buttons, joystick and touchpad do what their owner wants, Android Auto
 * first of all. A fork of shakhid's iDrive Buttons (shakhid/idrive7-apps, MIT): see NOTICE for what is theirs.
 *
 * Works in the background, started with the car (app.json autostart); engine.js does the work, this file starts it and draws the pages.
 */
const os = require('os');
const path = require('path');
const v8 = require('v8');
const vm = require('vm');
// no connection to the GPU renderer and no timer waiting for it in the background: screen.js turns it on while the screen is open
process.env.MGU_RENDERER = 'software';
const mgu = require('./kit/mgu');
const { createEngine } = require('./engine');
const view = require('./view');
const applog = require('./applog');
const svclog = require('./svclog');
const { createScreen, forget } = require('./screen');
const { tr } = view;

const LOG_FILE = 'idrive_buttons_aa.log';         // the kit's, by the app's id
/* what pages.js loads; forgotten when the screen is closed */
const PAGE_FILES = ['pages', 'pagebuttons', 'pagepad', 'pagesettings', 'pagelog', 'draw'].map((f) => path.join(__dirname, f + '.js'));
/* the memory of a closed screen given back at once (shakhid): one run of a few ms */
function collect() {
    v8.setFlagsFromString('--expose_gc');
    const gc = vm.runInNewContext('gc');
    gc(); gc();
}

function background(bg) {
    const { settings, signals } = bg;
    const log = applog.createLog(bg.log, { file: path.join(bg.dataDir || '.', LOG_FILE) });
    log.info('start ' + bg.spec.version + ': reason ' + (bg.app && bg.app.startReason) + ', the head unit is up ' + Math.round(os.uptime()) + ' s');
    const engine = createEngine({ settings, signals, log, dataDir: bg.dataDir, spec: bg.spec });
    settings.onChange(() => { try { engine.changed(); } catch (e) { log.warn('settings: ' + (e && e.message || e)); } });
    if (bg.app && typeof bg.app.on === 'function') bg.app.on('shutdown', () => { engine.stop(); });
    return { engine, ready: engine.connect() };
}

/** one line for the car's own menu */
function statusLine(st) {
    if (!st.on) return tr('Вимкнено', 'Off');
    if (st.rival) return tr('Працює і стара iDrive Buttons: видали її', 'The original iDrive Buttons runs too: remove it');
    return 'Android Auto: ' + (st.phone === true ? tr('телефон є', 'phone connected') : st.phone === false ? tr('телефона немає', 'no phone') : tr('машина не відповіла', 'no answer'))
        + (st.service === 'own' ? '' : tr('. Постав iDrive Buttons AA service', '. Install iDrive Buttons AA service'));
}

mgu.run({
    background,
    async start(ctx) {
        const ui = ctx.ui, engine = ctx.background && ctx.background.engine, logFile = path.join(ctx.dataDir || '.', LOG_FILE);
        view.setLanguage(ctx.settings.get('language'));
        ctx.settings.onChange((key) => { if (key === 'language') view.setLanguage(ctx.settings.get('language')); });
        const screen = createScreen({ ctx, load: () => require('./pages'), failed: () => ui.open('MENU'), gc: collect,
            pages: { engine, logFile, service: () => svclog.lines(100) }, unload: () => forget(PAGE_FILES, require.cache) });
        const show = () => (engine && ui.isVisible('MENU') ? ui.text('STATUS', statusLine(engine.status())) : Promise.resolve());
        ui.onVisible((name, on) => {
            if (name === 'MAIN') { if (on) screen.show(); else screen.hide(); }
            // the car's own menu lies over the drawn screen: the kit takes the picture away for its screen "SETTINGS" (display.js)
            if (name === 'MENU' && typeof ui._setVisible === 'function') ui._setVisible('SETTINGS', on);
            if (name === 'MENU' && on) show();
        });
        ui.onClick('BTN_MENU', () => ui.open('MENU'));
        ui.onClick('BTN_TEACH', () => { if (engine) engine.teach(); return ui.text('STATUS', tr('Відкрий Android Auto протягом хвилини', 'Open Android Auto within a minute')); });
        ui.onClick('BTN_RESET', () => { if (engine) engine.reset(); return show(); });
        if (ui.isVisible('MAIN')) screen.show();
    },
});
