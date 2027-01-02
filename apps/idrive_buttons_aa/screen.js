'use strict';
/*
 * screen.js - the drawn screen's housekeeping (as in HUD Signals), so that it costs nothing while it is closed. The pages (pages.js and what it loads) are read when
 * the screen opens; the connection to the GPU renderer (idrive7-renderd) is there only while it is open. CLOSE_MS after it closed
 * the pages, the fonts, the pictures and the frames are let go and the memory is given back. In the background nothing is drawn,
 * sent or waited for.
 *
 * While it is open a frame is drawn when something on it changed, and once a second (the renderer hides an app that is silent
 * for 3 s). The car's speed and mode change nothing on it. An error here is logged and never reaches the app's other work.
 */
const CLOSE_MS = 3000, READY_MS = 700, SOFT_MS = 1500, TICK_MS = 1000, W = 1600, H = 520;

/* o: { ctx, pages (more for createPages: reset(), logFile), load() -> pages.js (required there), unload() (its modules and the
 *      fonts forgotten), failed() (no pages: the car's own menu), gc() } */
function createScreen(o) {
    const ctx = o.ctx, ui = ctx.ui, d = ctx.display, log = ctx.log, SCREEN = 'MAIN', GFX = 'MAIN_GFX';
    const safe = (name, fn) => function () { try { return fn.apply(null, arguments); } catch (e) { log.warn('screen ' + name + ': ' + (e && e.stack || e)); return undefined; } };
    const state = { tab: null, section: null };
    let pages = null, broken = false, wired = false, visible = false, due = null, painted = 0, closing = null, ticking = null, dirty = true;
    const gpuOn = () => typeof d.active === 'function' && d.active(SCREEN);

    const paint = safe('draw', () => {
        if (due) { clearTimeout(due); due = null; }
        if (!visible || !pages) return;
        dirty = false; painted = Date.now();
        const cv = ctx.canvas(W, H);
        pages.draw(cv);
        Promise.resolve(ui.image(GFX, cv)).catch((e) => log.warn('screen image: ' + (e && e.message || e)));
    });
    /* draw soon: several changes make one frame. Without the renderer a frame is a picture made here, so they come seldom */
    function later() {
        dirty = true;
        if (!visible || due) return;
        due = setTimeout(paint, gpuOn() ? 0 : Math.max(0, SOFT_MS - (Date.now() - painted)));
    }
    const renderer = safe('renderer', (on) => {
        process.env.MGU_RENDERER = on ? 'auto' : 'software';
        d._mode();
    });
    // a frame drawn before the renderer was ready, or while a message of the car covered the screen, is put right by this too
    const tick = () => {
        if (visible && gpuOn() && !d.sheet && Date.now() - painted >= TICK_MS - 50) paint();
        else if (visible && dirty) later();
    };
    /* all that opening the screen took is let go: the kit's frames and pictures (display.js, mgu.js), its fonts, the pages */
    const release = safe('close', () => {
        renderer(false);
        if (d.keepTimer) { clearInterval(d.keepTimer); d.keepTimer = null; }       // the kit makes it again with the next frame
        ['app', 'last', 'saved', 'lastWords', 'outRec', 'chromeRec', 'sheetRec', 'sheetTargets', 'pageTargets', 'pageScroll', 'tabInfo', 'tabs', '_btns'].forEach((k) => { d[k] = null; });
        if (d.recorders) d.recorders.clear();
        if (ui._invalidate) ui._invalidate();
        pages = null;
        o.unload();
        o.gc();
    });

    /* the kit's events: taken once, when the screen opens first; they go to the pages there are now */
    function wire() {
        wired = true;
        ctx.onTab((i) => { const k = pages && pages.tabs()[i]; if (k) api.go(k); });
        ctx.onTap(safe('tap', (x, y) => { if (pages) pages.tap(x, y); }));
        ctx.onScroll(safe('scroll', (dy) => { const moved = !!pages && pages.scroll(dy); if (moved) later(); return moved; }));
        ctx.onLayout(() => { if (visible) { if (gpuOn()) paint(); else later(); } });
        ctx.settings.onChange(safe('setting', (key) => { if (pages) pages.setting(key); later(); }));
        // the kit moves the controller's place and draws the ring; the field under it is drawn filled
        if (typeof d._focus === 'function') {
            const focus = d._focus;
            d._focus = function (q) { focus.call(d, q); if (visible && !d.sheet) later(); };
        }
        if (typeof ctx.hideButton === 'function') { ctx.hideButton('BTN_MENU'); ctx.hideButton('BTN_PAGE'); }
        ui.onClick('BTN_PAGE', () => { if (!pages) return; const l = pages.tabs(); api.go(l[(l.indexOf(state.tab) + 1) % l.length]); });
    }

    const api = {
        show: safe('show', () => {
            if (closing) { clearTimeout(closing); closing = null; }
            if (visible || broken) return;
            if (!pages) {
                try { pages = o.load().createPages(Object.assign({ ctx, state, later }, o.pages)); } catch (e) {
                    broken = true;
                    log.error('pages: ' + (e && e.stack || e));
                    o.failed();
                    return;
                }
            }
            if (!wired) wire();
            visible = true;
            pages.open();
            if (!d.gpu) renderer(true);
            // the first frame when the renderer answered (onLayout), or without it a little later
            if (gpuOn()) paint(); else if (!due) due = setTimeout(paint, READY_MS);
            if (!ticking) ticking = setInterval(tick, TICK_MS);
        }),
        hide: safe('hide', () => {
            if (!visible) return;
            visible = false;
            pages.close();
            if (due) { clearTimeout(due); due = null; }
            if (ticking) { clearInterval(ticking); ticking = null; }
            if (closing) clearTimeout(closing);
            closing = setTimeout(() => { closing = null; if (!visible) release(); }, CLOSE_MS);
            if (closing.unref) closing.unref();
        }),
        go: safe('tab', (key) => { if (!pages) return; pages.go(key); paint(); }),
        later, state, pages: () => pages, visible: () => visible,
    };

    return api;
}

/* the modules in `files` (paths) forgotten, also by the ones that loaded them */
function forget(files, cache) {
    Object.keys(cache).forEach((k) => { const m = cache[k]; if (m && m.children) m.children = m.children.filter((c) => files.indexOf(c.filename) < 0); });
    files.forEach((f) => { delete cache[f]; });
}

module.exports = { createScreen, forget, CLOSE_MS };
