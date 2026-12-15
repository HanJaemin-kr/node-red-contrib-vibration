'use strict';

const { interpolatePeak } = require('./fft');
const { ratioAt } = require('./indicators');

/**
 * Estimate shaft frequency from the 1X peak near a nominal frequency.
 * Falls back to nominal when no local maximum in the search range stands
 * out from the background by at least minRatio.
 *
 * @returns {{hz:number, source:'estimated'|'nominal'}}
 */
function estimateShaftHz(spec, nominalHz, opts = {}) {
    if (!(nominalHz > 0)) { throw new RangeError('nominal speed must be a positive number'); }
    const tolerance = opts.tolerance == null ? 0.1 : opts.tolerance;
    const minRatio = opts.minRatio == null ? 3 : opts.minRatio;
    const a = spec.amplitudes;
    const res = spec.resolution;
    const kLo = Math.max(1, Math.ceil((nominalHz * (1 - tolerance)) / res));
    const kHi = Math.min(a.length - 2, Math.floor((nominalHz * (1 + tolerance)) / res));

    let best = -1;
    for (let k = kLo; k <= kHi; k++) {
        if (a[k] > a[k - 1] && a[k] >= a[k + 1] && (best < 0 || a[k] > a[best])) { best = k; }
    }
    if (best >= 0) {
        const peak = interpolatePeak(spec, best);
        const r = ratioAt(spec, peak.frequency);
        if (r && r.ratio >= minRatio) { return { hz: peak.frequency, source: 'estimated' }; }
    }
    return { hz: nominalHz, source: 'nominal' };
}

module.exports = { estimateShaftHz };
