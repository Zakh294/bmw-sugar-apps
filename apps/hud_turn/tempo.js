'use strict';
/**
 * tempo.js - whether the car comes too fast at the next bend or turn: how hard it would have to brake from now on to
 * take it calmly. The arrow turns amber, then red (setting "tempo"). No number is shown: the map's bends are drawn by
 * hand, good enough to say "slow down", not to say how fast is safe. It knows nothing of rain, ice or traffic.
 *
 *   need(m, advance, kmh) -> m/s2 of braking needed (0: none)
 *   approach(m, kmh, was) -> 0, 1 amber, 2 red by how near the turn is (setting "approach")
 *   new Tempo().step(need, now) -> 0 calm, 1 amber, 2 red (kept for a second, so it does not flicker)
 * Plain Node 8.
 */
const RP = require('./roadpath');

const LATERAL = 4;              // m/s2 sideways that still feels calm
const AMBER = 2.5, RED = 4;     // m/s2 of braking: more than usual; hard
const WIN = 12;                 // a bend's radius from the direction's change over 12 m each side
const STEP = 6;
// a turn at a junction by its angle: [degrees, km/h]
const TURNS = [[35, 60], [60, 38], [90, 26], [135, 18], [180, 12]];

function turnSpeed(m) {
    if (!m) return null;
    if (m.type === 'roundabout') return 30;
    if (m.type === 'uturn') return 12;
    if (m.type !== 'turn') return null;
    const a = Math.abs(typeof m.precise === 'number' ? m.precise : m.angle || 0);
    if (a < TURNS[0][0]) return null;
    for (let i = 1; i < TURNS.length; i++) {
        const p = TURNS[i - 1], q = TURNS[i];
        if (a <= q[0]) return p[1] + (q[1] - p[1]) * (a - p[0]) / (q[0] - p[0]);
    }
    return 12;
}

/** The calm speeds along a road from the map: [[metres along it, m/s], ...], only where it bends. Kept on the path. */
function bends(path) {
    if (path.calm) return path.calm;
    const out = [];
    for (let d = WIN; d <= path.len - WIN; d += STEP) {
        const a = Math.abs(RP.wrap(RP.headingAt(path, d + WIN - 4) - RP.headingAt(path, d - WIN))) * RP.RAD;
        // under 11 degrees over the window: the map's own roughness
        if (a > 0.2) out.push([d, Math.sqrt(LATERAL * (2 * WIN - 4) / a), a]);
    }
    // with no route (the road ahead) a corner is a guess: the car may as well go another way there. Only bends count.
    path.calm = path.look ? out.filter((b) => !out.some((c) => c[2] > 1 && Math.abs(c[0] - b[0]) <= 2 * WIN)) : out;
    return path.calm;
}

function need(m, advance, kmh) {
    const v = kmh / 3.6;
    if (!m || !(v > 5)) return 0;
    let most = 0;
    const at = (d, vt) => { if (v > vt) most = Math.max(most, (v * v - vt * vt) / (2 * Math.max(8, d))); };
    if (m.path && m.path.pts) bends(m.path).forEach((b) => { const d = b[0] - (advance || 0); if (d > 0) at(d, b[1]); });
    const t = turnSpeed(m);
    if (t !== null && typeof m.dist === 'number') at(m.dist - 5, t / 3.6);
    // the road ahead with no route never says more than amber
    return m.type === 'ahead' ? Math.min(most, RED - 0.01) : most;
}

/**
 * How near the turn is, as a colour: 0 far (the arrow's own colour), 1 amber: get ready, 2 red: now. By the time left at
 * this speed, never later than 120 m and 40 m. was: the level before (kept 10 % longer, so it does not flicker).
 */
function approach(m, kmh, was) {
    if (!m || typeof m.dist !== 'number' || !/^(turn|fork|uturn|roundabout)$/.test(m.type)) return 0;
    const v = Math.max(0, kmh || 0) / 3.6, k = (l) => (was >= l ? 1.1 : 1);
    if (m.dist <= Math.max(40, v * 3.5) * k(2)) return 2;
    return m.dist <= Math.max(120, v * 9) * k(1) ? 1 : 0;
}

class Tempo {
    constructor() { this.level = 0; this.t = 0; }
    step(a, now) {
        const want = a >= RED ? 2 : a >= AMBER ? 1 : 0;
        if (want >= this.level) { this.level = want; this.t = now; } else if (now - this.t > 1000) { this.level = want; this.t = now; }
        return this.level;
    }
}

module.exports = { approach, need, turnSpeed, bends, Tempo, AMBER, RED };
