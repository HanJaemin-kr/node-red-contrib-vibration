'use strict';

const { bandRms, resolveVelocityBand } = require('./fft');
const { UNITS } = require('./indicators');

/**
 * Velocity RMS in mm/s from an acceleration, velocity or displacement waveform. Uses fft.bandRms
 * (mean removed, zero-padded, rectangular window, Parseval), the same path as
 * fft.velocityRmsFromAcceleration: acceleration is integrated, velocity passed through and
 * displacement differentiated, so the three give the same result for the same vibration.
 * The band is resolved with fft.resolveVelocityBand (upper edge cut at Nyquist, with a warning).
 *
 * With a rectangular window, a record that is not a whole number of cycles leaks energy into
 * neighbouring bins. Integrating (acceleration) and differentiating (displacement) weight that leakage
 * by frequency, so those inputs can be off by a few percent on such records, depending on the phase at
 * the record edges. Velocity input is not weighted and is not affected this way.
 *
 * @param {number[]} samples
 * @param {number} sampleRate Hz
 * @param {object} [opts]
 * @param {'g'|'m/s2'|'mm/s'|'in/s'|'um'|'mil'} [opts.unit='g'] unit of the samples (indicators.UNITS)
 * @param {number} [opts.fmin=10] lower band edge, Hz (inclusive)
 * @param {number} [opts.fmax=1000] upper band edge, Hz (inclusive)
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
        differentiate: u.kind === 'displacement'
    });
    return { rms: rms * u.toSI * 1000, band, warnings };
}

module.exports = { velocityRms };
