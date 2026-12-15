'use strict';

const NAMES = ['BPFO', 'BPFI', 'BSF', 'FTF'];

function positive(value, field) {
    const v = Number(value);
    if (!Number.isFinite(v) || v <= 0) { throw new RangeError('bearing ' + field + ' must be a positive number'); }
    return v;
}

/**
 * Bearing defect frequencies as multiples of shaft speed (orders).
 *
 * Accepts geometry { balls, ballDiameter, pitchDiameter, contactAngle (deg, default 0) }
 * or orders { bpfo, bpfi, bsf, ftf } (any subset). BSF is the ball spin
 * frequency (1x convention; some catalogues list 2x).
 *
 * @returns {{BPFO?:number, BPFI?:number, BSF?:number, FTF?:number}}
 */
function faultOrders(spec) {
    if (spec == null || typeof spec !== 'object') { throw new RangeError('bearing must be an object'); }

    if (spec.balls != null || spec.ballDiameter != null || spec.pitchDiameter != null) {
        const balls = Number(spec.balls);
        if (!Number.isInteger(balls) || balls < 3) { throw new RangeError('bearing balls must be an integer of at least 3'); }
        const bd = positive(spec.ballDiameter, 'ballDiameter');
        const pd = positive(spec.pitchDiameter, 'pitchDiameter');
        if (bd >= pd) { throw new RangeError('bearing ballDiameter must be smaller than pitchDiameter'); }
        const angle = spec.contactAngle == null || spec.contactAngle === '' ? 0 : Number(spec.contactAngle);
        if (!Number.isFinite(angle) || angle < 0 || angle > 60) {
            throw new RangeError('bearing contactAngle must be between 0 and 60 degrees');
        }
        const r = (bd / pd) * Math.cos((angle * Math.PI) / 180);
        return {
            BPFO: (balls / 2) * (1 - r),
            BPFI: (balls / 2) * (1 + r),
            BSF: (pd / (2 * bd)) * (1 - r * r),
            FTF: 0.5 * (1 - r)
        };
    }

    const out = {};
    for (const name of NAMES) {
        const raw = spec[name.toLowerCase()];
        if (raw != null && raw !== '') { out[name] = positive(raw, name.toLowerCase()); }
    }
    if (Object.keys(out).length === 0) {
        throw new RangeError('bearing needs geometry (balls, ballDiameter, pitchDiameter) or at least one order (bpfo, bpfi, bsf, ftf)');
    }
    return out;
}

module.exports = { NAMES, faultOrders };
