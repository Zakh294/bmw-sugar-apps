'use strict';
/**
 * iDrive Buttons AA service (native/idrive_buttons_aa): the library in the car's HMI, built here (g++) with a stand-in HMI. After
 * shakhid's nav_buttongate_test.js (shakhid/idrive7-apps, MIT). Checked: every message is passed on; nothing changes while the gate file
 * is missing, old or names no button; a short press is hidden, OPTION too; held 2 s it reaches BMW, with "+" it does not; MENU and BACK
 * never change; the joystick held; the original's library before or after it (when its file is given in NAV_BUTTONGATE); the committed
 * library needs nothing the unit lacks; the guard and the units.
 *   node test/idrive_buttons_aa/buttongate_test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const DIR = path.join(__dirname, '..', '..', 'native', 'idrive_buttons_aa'), INC = path.join(DIR, 'vsomeip-include', 'interface', 'compat'), PRE = path.join(DIR, 'prebuilt');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'sbg-')), LOG = path.join(T, 'log'), GATE = path.join(T, 'gate'), SO = path.join(T, 'sbg.so'), HMI = path.join(T, 'hmi');
const sh = (cmd, args, env) => execFileSync(cmd, args, { encoding: 'utf8', env: Object.assign({}, process.env, env || {}) });
fs.mkdirSync(LOG);
sh('g++', ['-std=c++14', '-shared', '-fPIC', '-I' + INC, '-o', path.join(T, 'libfakecapi.so'), path.join(DIR, 'test', 'fake_capi.cpp')]);
sh('g++', ['-std=c++14', '-I' + INC, '-o', HMI, path.join(DIR, 'test', 'fake_hmi.cpp'), '-L' + T, '-lfakecapi', '-Wl,-rpath,' + T]);
sh('g++', ['-std=c++14', '-O2', '-Wall', '-Wextra', '-Werror', '-shared', '-fPIC', '-I' + INC].concat([['LOG_DIR', LOG], ['GATE', GATE], ['PRESS', path.join(T, 'press')], ['TURN', path.join(T, 'turn')], ['KEY', path.join(T, 'key')], ['SKIP', path.join(T, 'skip')]].map((d) => '-DSBG_' + d[0] + '="' + d[1] + '"'),
    ['-o', SO, path.join(DIR, 'sugar-buttongate.cpp'), '-ldl']));
const log = () => fs.readFileSync(path.join(LOG, 'hmi.log'), 'utf8');
const gate = (words, age) => { fs.writeFileSync(GATE, words); const t = Date.now() / 1000 - (age || 0); fs.utimesSync(GATE, t, t); };
// the eight button bytes (MENU BACK OPTION COM MEDIA NAV MAP -) in, what the HMI got out
const row = (b) => '0 ' + b.split('').map((c) => '0' + c).join(' ');
const seq = (list, preload) => execFileSync(HMI, ['seq'], { encoding: 'utf8', env: Object.assign({}, process.env, { LD_PRELOAD: preload || SO }), input: list.map(row).join('\n') + '\n' }).trim().split('\n').map((l) => l.split(' ').map((x) => x[1]).join(''));
const NO = '00000007', OPT = ['00100007', '00200007'], NAV = ['00000107', '00000207'];

assert.strictEqual(sh(HMI, ['3'], { LD_PRELOAD: SO }).trim(), 'calls 9 bad 0', 'every message passed on');
assert(/start sugar-buttongate 1\.1\.0 pid \d+ hook ok/.test(log()));
const press = [NO, OPT[0], OPT[0], NO];
assert.deepStrictEqual(seq(press), press, 'no gate file');
gate('opt nav', 5); assert.deepStrictEqual(seq(press), press, 'an old one');
gate('nav+ map'); assert.deepStrictEqual(seq(press), press, 'OPTION not named');
gate('nav opt'); assert.deepStrictEqual(seq(press), [NO, NO, NO, NO], 'OPTION hidden');
assert(/ opt hidden/.test(log()));
gate('opt'); assert.deepStrictEqual(seq([NO, OPT[0], OPT[1], OPT[1], NO]), [NO, NO, OPT[0], OPT[1], NO], 'OPTION held 2 s: BMW\'s');
gate('opt+'); assert.deepStrictEqual(seq([NO, OPT[0], OPT[1], NO]), [NO, NO, NO, NO], 'OPTION held: the app\'s');
gate('opt+ nav+ map+ com+ media+');
assert.deepStrictEqual(seq([NO, '10000007', NO, '01000007', NO]), [NO, '10000007', NO, '01000007', NO], 'MENU and BACK are BMW\'s, always');
assert.deepStrictEqual(seq([NO, NAV[0], NO, '00010007', NO, '00001007', NO, '00000017', NO]), Array(9).fill(NO), 'the other four');

// the joystick held, with its word
const tilts = (steps, words) => {
    const all = []; let at = 0, last = 0;
    steps.forEach((s, i) => { at += s[0]; all.push([1300 + at, 'b508 8002 0' + (i + 1) + ' 00 00 00 0' + s[1]]); });
    for (let t = 0; t <= 1600 + at; t += 20) all.push([t, '1234 8001 aa']);
    all.sort((a, b) => a[0] - b[0]);
    const input = all.map((x) => { const l = (x[0] - last) + ' ' + x[1]; last = x[0]; return l; }).join('\n') + '\n';
    gate(words);
    const touch = spawn('sh', ['-c', 'while :; do touch "$0"; sleep 0.1; done', GATE]);
    try { return execFileSync(HMI, ['any'], { encoding: 'utf8', env: Object.assign({}, process.env, { LD_PRELOAD: SO, FAKE_SAY: '1' }), input }).trim().split('\n').map((x) => x.split(' ')).filter((x) => x[2] === '8002').map((x) => [Number(x[3]), Number(x[7])]); } finally { touch.kill(); }
};
assert.deepStrictEqual(tilts([[0, 0], [100, 1], [150, 0]], 'opt tn400'), [[1, 0], [2, 1], [3, 0]], 'short: BMW\'s');
assert.deepStrictEqual(tilts([[0, 0], [100, 1], [600, 0], [100, 0]], 'opt tn400'), [[1, 0], [3, 0], [4, 0]], 'held: the app\'s');

// the track rocker of the wheel, asked for by the app: [ms after the lead, 'next' | 'prev'] and the car's own messages [ms, byte]
const skips = (car, asks, every) => {
    const all = car.map((c) => [c[0] < 0 ? 0 : 1300 + c[0], 'b505 8003 0' + c[1]]); let last = 0;
    for (let t = 0; t <= 2300; t += every || 20) all.push([t, '1234 8001 aa']);
    all.sort((a, b) => a[0] - b[0]);
    const input = all.map((x) => { const l = (x[0] - last) + ' ' + x[1]; last = x[0]; return l; }).join('\n') + '\n';
    fs.writeFileSync(path.join(LOG, 'hmi.log'), '');
    const kids = asks.map((q) => spawn('sh', ['-c', 'sleep ' + (1300 + q[0]) / 1000 + '; printf %s "$1" > "$0"', path.join(T, 'skip'), q[1]]));
    try { return execFileSync(HMI, ['any'], { encoding: 'utf8', env: Object.assign({}, process.env, { LD_PRELOAD: SO, FAKE_SAY: '1' }), input }).trim().split('\n').map((x) => x.split(' ')).filter((x) => x[2] === '8003').map((x) => [Number(x[3]), Number(x[0])]); } finally { kids.forEach((k) => k.kill()); }
};
const vals = (r) => r.map((x) => x[0]);
let sk = skips([[-1, 0]], [[200, 'next']]);
assert.deepStrictEqual(vals(sk), [0, 2, 0], 'on, and let go'); assert(sk[2][1] - sk[1][1] >= 115 && sk[2][1] - sk[1][1] < 260, 'after 0.12 s'); assert(/skip: next pressed for the app/.test(log()));
assert.deepStrictEqual(vals(skips([[-1, 0]], [[200, 'prev'], [600, 'prev']])), [0, 1, 0, 1, 0], 'back, twice');
assert.deepStrictEqual(vals(skips([], [[200, 'next']])), [], 'the rocker never said anything'); assert(/not known yet/.test(log()));
assert.deepStrictEqual(vals(skips([[0, 2]], [[200, 'next']])), [2], 'pressed by hand'); assert(/rocker is in use/.test(log()));
assert.deepStrictEqual(vals(skips([[-1, 0]], [[200, 'next']], 500)), [0], 'too few messages'); assert.deepStrictEqual(vals(skips([[-1, 0]], [[200, 'volume']])), [0], 'another word');
assert.deepStrictEqual(vals(skips([[-1, 0], [260, 1], [400, 0]], [[200, 'next']])).slice(-3), [0, 1, 0], 'the wheel in the middle of ours: ours ends first');

// beside the original's library, which writes elsewhere: both are called, once each
const other = process.env.NAV_BUTTONGATE;
if (other) for (const order of [[other, SO], [SO, other]]) { gate('opt'); assert.deepStrictEqual(seq(press, order.join(' ')), [NO, NO, NO, NO]); assert.strictEqual(sh(HMI, ['2'], { LD_PRELOAD: order.join(' ') }).trim(), 'calls 6 bad 0'); }

// what goes to the car
const bin = path.join(PRE, 'sugar-buttongate.so');
(sh('objdump', ['-T', bin]).match(/\((GLIBC|GLIBCXX)_[0-9.]+\)/g)).forEach((v) => { const m = /\((\w+?)_([0-9.]+)\)/.exec(v), n = m[2].split('.').map(Number); assert(m[1] === 'GLIBC' ? n[1] <= 27 : (n[2] || 0) <= 24, v + ' is newer than the unit\'s'); });
assert(/sugar-buttongate 1\.1\.0/.test(fs.readFileSync(bin, 'latin1')), 'the committed library is this version');
const comp = JSON.parse(fs.readFileSync(path.join(PRE, 'component.json'), 'utf8')), guard = fs.readFileSync(path.join(PRE, 'guard.sh'), 'utf8');
assert.strictEqual(comp.version, '1.1.0'); assert.strictEqual(comp.id, 'sugar-buttongate');
sh('sh', ['-n', path.join(PRE, 'guard.sh')]);
assert(/MAX=2/.test(guard) && /chmod 1777 \/run\/sugar-buttongate/.test(guard) && !/\/nav-buttongate/.test(guard.replace(/^#.*$/mg, '')), 'the guard has our own folders');
assert(/After=.*mgu-inputgate-guard\.service.*nav-buttongate-guard\.service/.test(fs.readFileSync(path.join(PRE, 'sugar-buttongate-guard.service'), 'utf8')));
assert('zz-sugar-buttongate.conf' > 'zz-nav-buttongate.conf', 'our drop-in is read last: its LD_PRELOAD holds all of them');
const repo = JSON.parse(fs.readFileSync(path.join(DIR, '..', '..', 'mgu-repo.json'), 'utf8')), app = require('../../apps/idrive_buttons_aa/app.json');
assert(repo.components.some((c) => c.id === comp.id && fs.existsSync(path.join(DIR, '..', '..', c.path, 'component.json')))); assert.strictEqual(app.requires[comp.id], comp.version);
fs.rmSync ? fs.rmSync(T, { recursive: true, force: true }) : execFileSync('rm', ['-r', T]);
console.log('button service ok');
