'use strict';

const { nextPow2, fftInPlace, resolveVelocityBand } = require('./fft');
const { UNITS } = require('./indicators');

/**
 * Velocity RMS in mm/s from an acceleration, velocity or displacement waveform, computed in the
 * frequency domain (mean removed, rectangular window, Parseval). Each bin is divided by 2*pi*f for
 * acceleration (integration), kept as is for velocity and multiplied by 2*pi*f for displacement
 * (differentiation), so the three give the same result for the same vibration.
 * The band is resolved with fft.resolveVelocityBand (upper edge cut at Nyquist, with a warning).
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
    const u = Object.prototype.hasOwnProperty.call(UNITS, unit) ? UNITS[unit] : null;
    if (!u) { throw new RangeError('unit must be one of ' + Object.keys(UNITS).map(k => '"' + k + '"').join(', ')); }
    const n = samples.length;
    if (n < 2) { throw new RangeError('need at least 2 samples'); }
    const { band, warnings } = resolveVelocityBand(opts.fmin, opts.fmax, sampleRate);

    let mean = 0;
    for (let i = 0; i < n; i++) { mean += samples[i]; }
    mean /= n;
    const nfft = nextPow2(n);
    const re = new Float64Array(nfft);
    const im = new Float64Array(nfft);
    for (let i = 0; i < n; i++) { re[i] = samples[i] - mean; }
    fftInPlace(re, im);

    let energy = 0;
    for (let k = 1; k <= nfft / 2; k++) {
        const f = (k * sampleRate) / nfft;
        if (f < band[0] || f > band[1]) { continue; }
        const w = 2 * Math.PI * f;
        let p = re[k] * re[k] + im[k] * im[k];
        if (u.kind === 'acceleration') { p /= w * w; }
        else if (u.kind === 'displacement') { p *= w * w; }
        energy += (k === nfft / 2) ? p : 2 * p;
    }
    return { rms: Math.sqrt(energy / (n * nfft)) * u.toSI * 1000, band, warnings };
}

module.exports = { velocityRms };
