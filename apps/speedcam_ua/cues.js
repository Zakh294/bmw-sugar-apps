'use strict';
/**
 * cues.js - when a warning sounds.
 *
 *   const c = new Cues(() => ({ when: 'always' | 'over' }));
 *   c.next(key, alert, t) -> 'alert' (the chosen chime), 'over' (the alarm) or null, on every tick
 *
 * A warning begins with the chime, or with the alarm when the car is already far over the limit (a fine). The alarm
 * comes once more when the speed goes over the limit, and a last time where braking has to begin to pass the camera
 * within the limit, if the car is still far over it. "over": no chime while the speed is within the limit. A warning
 * that goes on (alert.again: the next camera right after this one) makes no new chime.
 * Plain Node 8.
 */
const BRAKE = 2.5;              // m/s2: firm, not hard
const REACT_S = 1.5;
const GAP_MS = 4000;            // the last call not right after another sound

/** Metres needed to slow from speed to limit (km/h). */
function brakeMetres(speed, limit) {
    const v = speed / 3.6, l = limit / 3.6;
    return v > l ? v * REACT_S + (v * v - l * l) / (2 * BRAKE) : 0;
}

class Cues {
    constructor(opts) {
        this.opts = opts || (() => ({}));
        this.now = { key: null, over: false, last: false };
        this.t = -Infinity;
    }

    next(key, alert, t) {
        const s = this._next(key, alert, t);
        if (s) this.t = t;
        return s;
    }

    _next(key, alert, t) {
        const was = this.now;
        if (key === null || !alert) { if (was.key !== null) this.now = { key: null, over: false, last: false }; return null; }
        if (key !== was.key) {
            this.now = { key, over: alert.over > 0, last: false };
            if (alert.over === 2) return 'over';
            if (alert.again || (this.opts().when === 'over' && !alert.over && alert.limit > 0)) return null;
            return 'alert';
        }
        if (alert.over && !was.over) { was.over = true; return 'over'; }
        if (alert.over === 2 && !was.last && !alert.zone && alert.dist <= brakeMetres(alert.speed, alert.limit) && t - this.t >= GAP_MS) { was.last = true; return 'over'; }
        return null;
    }
}

module.exports = { Cues, brakeMetres };
