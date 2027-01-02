'use strict';
/*
 * labels.js - the settings' names on the drawn pages. Ukrainian: as in app.json (also the car's own menu); English: here.
 */
const { NAMES } = require('./actions');
const { tr } = require('./view');
const EN = {
    enabled: 'Enabled', navPress: 'Pressing NAV', mapPress: 'Pressing MAP', comPress: 'Pressing COM', mediaPress: 'Pressing MEDIA', optionPress: 'Pressing OPTION',
    second: 'Second press of NAV / MAP opens BMW\'s map', navHold: 'Holding NAV', mapHold: 'Holding MAP', comHold: 'Holding COM', mediaHold: 'Holding MEDIA', optionHold: 'Holding OPTION', menuHold: 'Holding MENU',
    holdMs: 'Button hold time, ms', knobUp: 'Joystick held up', knobDown: 'Joystick held down', knobLeft: 'Joystick held left', knobRight: 'Joystick held right', knobMs: 'Joystick hold time, ms',
    windHold: 'Fast-forward while a track button is held', pad: 'Gestures on the knob\'s touchpad', padUp: 'Swipe up', padDown: 'Swipe down', padLeft: 'Swipe left', padRight: 'Swipe right', padDouble: 'Double tap',
    padSens: 'Swipe sensitivity', aaAgain: 'The same gesture again, in Android Auto', aaNone: 'No phone: instead of Android Auto', language: 'Language of these pages',
};
const VALUES = { none: 'Nothing', bmw: 'BMW\'s own' };
/** a setting's name */
const label = (s) => tr(s.label, EN[s.key] || s.label);
/** the name of one of its values; short: for a narrow field */
function value(s, v, short) {
    if (s.type === 'number') return v + ' %';
    const o = (s.options || []).find((x) => x[0] === v), uk = o ? o[1] : String(v);
    if (v === 'bmw' && short) return tr('Як у BMW', 'BMW\'s own');
    if (NAMES[v]) return tr(NAMES[v][0], NAMES[v][1]).replace(/^Android Auto: /, short ? 'AA: ' : 'Android Auto: ');
    return tr(short ? uk.replace(/:.*$/, '') : uk, (VALUES[v] || uk).replace(short ? /:.*$/ : /^$/, ''));
}
module.exports = { label, value, EN };
