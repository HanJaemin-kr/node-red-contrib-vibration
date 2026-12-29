'use strict';

const { bandRms, resolveVelocityBand } = require('./fft');
const { UNITS } = require('./indicators');

/**
 * Velocity RMS in mm/s from an acceleration, velocity or displacement waveform. Uses fft.bandRms
 * (mean removed, zero-padded, Parseval), the same path as
 * fft.velocityRmsFromAcceleration: acceleration is integrated, velocity passed through and
 * displacement differentiated, so the three give the same result for the same vibration.
 * The band is resolved with fft.resolveVelocityBand (upper edge cut at Nyquist, with a warning).
 *
 * With a rectangular window, a record that is not a whole number of cycles leaks energy into
 * neighbouring bins. Integrating (acceleration) and differentiating (displacement) weight that leakage
 * by frequency, so those inputs can be off by a few percent on such records, and displacement near the lower
 * band edge by far more, depending on the phase at the record edges. Velocity input is not weighted this way.
 * For steady vibration, opts.window = 'hann' can reduce this error when the record spans about 10 or more cycles
 * of the lowest frequency of interest and the tones are well inside the band. Near either edge the window can
 * spread energy outside the band. Keep the rectangular default for short records or changing vibration, since
 * a Hann window gives more weight to the middle of the record than to the ends.
 *
 * @param {number[]} samples
 * @param {number} sampleRate Hz
 * @param {object} [opts]
 * @param {'g'|'m/s2'|'mm/s'|'in/s'|'um'|'mil'} [opts.unit='g'] unit of the samples (indicators.UNITS)
 * @param {number} [opts.fmin=10] lower band edge, Hz (inclusive)
 * @param {number} [opts.fmax=1000] upper band edge, Hz (inclusive)
 * @param {'rectangular'|'hann'|'hamming'|'blackman'} [opts.window='rectangular']
 * @returns {{rms:number, band:number[], warnings:string[]}} RMS in mm/s, the band used and any warnings
 */
function velocityRms(samples, sampleRate, opts = {}) {
    const unit = opts.unit == null ? 'g' : opts.unit;
    const u = Object.hasOwn(UNITS, unit) ? UNITS[unit] : null;
    if (!u) { throw new RangeError('unit must be one of ' + Object.keys(UNITS).map(k => '"' + k + '"').join(', ')); }
    const { band, warnings } = resolveVelocityBand(opts.fmin, opts.fmax, sampleRate);
    const rms = bandRms(samples, sampleRate, {
        fmin: band[0],
        fmax: band[1],
        integrate: u.kind === 'acceleration',
        differentiate: u.kind === 'displacement',
        window: opts.window
    });
    return { rms: rms * u.toSI * 1000, band, warnings };
}

module.exports = { velocityRms };
