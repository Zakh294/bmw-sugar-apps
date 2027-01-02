'use strict';
/*
 * screens.js - the car's own screens a hold opens (actions.js SCREENS), asked for by their numbers. The HMI's context of a
 * screen also has focusIndex and listIndex, the row the knob stands on. Those of Apps are known from the car; a screen
 * without them is asked for with 0 and 0, and with what the car itself says once the screen has been in front: until then,
 * and only while a hold is set to it, the screen in front is read every TICK_MS. What was read is kept (save).
 * From shakhid/idrive7-apps, apps/idrive_buttons (MIT). No car or kit code: the tests run it on a fake clock.
 */
const TICK_MS = 2000, RETRY_MS = 10000;

/** o: { screens, wanted() -> names of the actions chosen, read() -> Promise<context>, ask(context) -> Promise<reply>, saved, save(all), setTimeout } */
function createScreens(o) {
    const own = (x, k) => Object.prototype.hasOwnProperty.call(x, k);
    const whole = (n) => Number.isInteger(n) && n >= 0;
    const known = {};
    let timer = null;
    const take = (name, c) => {
        if (!c || typeof c !== 'object' || c.visibleContext !== o.screens[name].visibleContext || !whole(c.focusIndex) || !whole(c.listIndex)) return false;
        known[name] = { visibleContext: c.visibleContext, focusIndex: c.focusIndex, listIndex: c.listIndex };
        return true;
    };
    const unknown = (name) => own(o.screens, name) && o.screens[name].focusIndex === undefined && !known[name];
    Object.keys(o.screens).forEach((n) => { if (unknown(n) && o.saved && typeof o.saved === 'object') take(n, o.saved[n]); });

    function tick() {
        timer = null;
        if (!o.wanted().some(unknown)) return;
        Promise.resolve().then(() => o.read()).then((c) => {
            const found = Object.keys(o.screens).filter((n) => unknown(n) && take(n, c));
            if (found.length) o.save(known);
            return TICK_MS;
        }).catch(() => RETRY_MS).then(arm);
    }
    function arm(ms) { if (timer === null && o.wanted().some(unknown)) timer = o.setTimeout(tick, ms); }
    const refused = (r) => !!r && typeof r === 'object' && r.errorCode !== undefined && ['OK', 'E_OK', 0].indexOf(r.errorCode) < 0;
    return {
        /** a setting changed, or the connection is there: read on if a chosen screen is still unknown */
        watch: () => arm(TICK_MS),
        has: (name) => own(o.screens, name),
        is: (name, c) => (c && c.visibleContext !== undefined ? Number(c.visibleContext) === o.screens[name].visibleContext : null),
        /** what the car said first; 0 and 0 when there is nothing yet, or when it refuses that */
        show(name) {
            const s = o.screens[name], plain = { visibleContext: s.visibleContext, focusIndex: s.focusIndex || 0, listIndex: s.listIndex || 0 };
            if (!known[name]) return o.ask(plain);
            return o.ask(known[name]).then((r) => (refused(r) ? o.ask(plain) : r));
        },
    };
}

module.exports = { createScreens, TICK_MS, RETRY_MS };
