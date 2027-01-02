'use strict';
/*
 * vehiclestate.js - the car's own state (de.bmw.infrastructure.VehicleCondition): 1-3 parked, 5 someone in the car,
 * 7 ignition on, 8 starting, 10 ready to drive (FAHREN), 12 switching off. Only read, nothing is asked of the car.
 * From shakhid/idrive7-apps (MIT, iDrive Buttons 0.4.1), there after kit/runtime/condition.js of idrive7-apps (MIT).
 *
 * The car sends it twice, with and without a CRC (some cars only the one without); a value without the state names the partial
 * networks it keeps awake instead, numbered the same.
 */
const CONDITIONS = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5,
    PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const IFACE = 'de.bmw.infrastructure.VehicleCondition';
const FIELDS = ['VehicleCondition', 'vehicleConditionNoCrc'];

const conditionOf = (x) => { const n = typeof x === 'number' ? x : CONDITIONS[x]; return n >= 1 && n <= 12 ? n : undefined; };

/* a VehicleCondition value (either copy) -> 1..12, or undefined */
function fromValue(v) {
    const n = conditionOf(v && v.statusConditionVehicle);
    if (n !== undefined) return n;
    const p = v && v.controlBasePartialNetworks;
    if (p === 0 || p === 'KEINE_KOMMUNIKATION') return 1;
    return conditionOf(typeof p === 'string' ? p.replace(/^KOM_/, '') : p);
}

/* onState(n) on each change of the state; resolves to the watch, or null */
function watchState(signals, log, onState) {
    let last;
    const on = (v) => {
        const n = fromValue(v);
        if (n === undefined || n === last) return;
        last = n;
        try { onState(n); } catch (e) { log.warn('vehicle state: ' + (e && e.message || e)); }
    };
    const handlers = {};
    FIELDS.forEach((f) => { handlers[f] = on; });
    return Promise.resolve().then(() => signals.watch(IFACE, '1', handlers, log))
        .catch((e) => { log.warn('vehicle state: ' + (e && e.message || e)); return null; });
}

module.exports = { CONDITIONS, IFACE, fromValue, watchState };
