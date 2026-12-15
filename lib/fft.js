'use strict';

const G = 9.80665; // standard gravity, m/s^2

/** Window functions with their coherent gain (mean of the window). */
const WINDOWS = {
    rectangular: { fn: () => 1, coherentGain: 1 },
    hann: { fn: (i, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)), coherentGain: 0.5 },
    hamming: { fn: (i, n) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (n - 1)), coherentGain: 0.54 },
    blackman: {
        fn: (i, n) => 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (n - 1)),
        coherentGain: 0.42
    }
};

function nextPow2(n) {
    let p = 1;
    while (p < n) { p <<= 1; }
    return p;
}

/**
 * In-place iterative radix-2 FFT. `re` and `im` must have a power-of-two length.
 */
function fftInPlace(re, im) {
    const n = re.length;
    if (n !== im.length) { throw new RangeError('re and im must have the same length'); }
    if (n === 0 || (n & (n - 1)) !== 0) { throw new RangeError('length must be a power of two'); }

    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) { j ^= bit; }
        j ^= bit;
        if (i < j) {
            let t = re[i]; re[i] = re[j]; re[j] = t;
            t = im[i]; im[i] = im[j]; im[j] = t;
        }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = (-2 * Math.PI) / len;
        const wRe = Math.cos(ang), wIm = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
            let curRe = 1, curIm = 0;
            const half = len >> 1;
            for (let k = 0; k < half; k++) {
                const aRe = re[i + k], aIm = im[i + k];
                const bRe = re[i + k + half] * curRe - im[i + k + half] * curIm;
                const bIm = re[i + k + half] * curIm + im[i + k + half] * curRe;
                re[i + k] = aRe + bRe; im[i + k] = aIm + bIm;
                re[i + k + half] = aRe - bRe; im[i + k + half] = aIm - bIm;
                const nRe = curRe * wRe - curIm * wIm;
                curIm = curRe * wIm + curIm * wRe;
                curRe = nRe;
            }
        }
    }
}

function removeMean(samples) {
    let s = 0;
    for (let i = 0; i < samples.length; i++) { s += samples[i]; }
    const m = s / samples.length;
    return Array.from(samples, x => x - m);
}

/**
 * Single-sided amplitude spectrum (peak amplitude per bin, in input units).
 * Zero-pads to the next power of two.
 *
 * @returns {{frequencies:number[], amplitudes:number[], resolution:number, nfft:number}}
 */
function spectrum(samples, sampleRate, opts = {}) {
    const n = samples.length;
    if (n < 2) { throw new RangeError('need at least 2 samples'); }
    if (!(sampleRate > 0)) { throw new RangeError('sampleRate must be a positive number'); }
    const win = WINDOWS[opts.window || 'hann'];
    if (!win) { throw new RangeError('unknown window: ' + opts.window); }

    const x = opts.removeDc === false ? Array.from(samples) : removeMean(samples);
    const nfft = nextPow2(n);
    const re = new Float64Array(nfft);
    const im = new Float64Array(nfft);
    for (let i = 0; i < n; i++) { re[i] = x[i] * win.fn(i, n); }
    fftInPlace(re, im);

    const bins = (nfft >> 1) + 1;
    const scale = 1 / (n * win.coherentGain);
    const frequencies = new Array(bins);
    const amplitudes = new Array(bins);
    for (let k = 0; k < bins; k++) {
        const mag = Math.hypot(re[k], im[k]) * scale;
        frequencies[k] = (k * sampleRate) / nfft;
        amplitudes[k] = (k === 0 || k === nfft / 2) ? mag : 2 * mag;
    }
    return { frequencies, amplitudes, resolution: sampleRate / nfft, nfft };
}

/**
 * Pick the largest local maxima of a spectrum.
 */
function peaks(spec, count = 5, opts = {}) {
    const { frequencies, amplitudes } = spec;
    const minFreq = opts.minFrequency || 0;
    const found = [];
    for (let k = 1; k < amplitudes.length - 1; k++) {
        if (frequencies[k] < minFreq) { continue; }
        if (amplitudes[k] > amplitudes[k - 1] && amplitudes[k] >= amplitudes[k + 1]) {
            found.push({ frequency: frequencies[k], amplitude: amplitudes[k] });
        }
    }
    found.sort((a, b) => b.amplitude - a.amplitude);
    return found.slice(0, count);
}

/**
 * Band-limited RMS of a signal, computed in the frequency domain
 * (rectangular window, Parseval). Optionally converts an acceleration
 * signal to velocity by dividing each bin by 2*pi*f.
 *
 * @param {number[]} samples
 * @param {number} sampleRate Hz
 * @param {object} opts
 * @param {number} [opts.fmin=0] lower band edge, Hz (inclusive)
 * @param {number} [opts.fmax=Nyquist] upper band edge, Hz (inclusive)
 * @param {boolean} [opts.integrate=false] treat input as acceleration and return velocity RMS
 * @returns {number} RMS in input units (or input units * s when integrating)
 */
function bandRms(samples, sampleRate, opts = {}) {
    const n = samples.length;
    if (n < 2) { throw new RangeError('need at least 2 samples'); }
    if (!(sampleRate > 0)) { throw new RangeError('sampleRate must be a positive number'); }
    const nyq = sampleRate / 2;
    const fmin = opts.fmin == null ? 0 : opts.fmin;
    const fmax = opts.fmax == null ? nyq : Math.min(opts.fmax, nyq);
    if (!(fmin < fmax)) { throw new RangeError('fmin must be lower than fmax'); }

    const x = removeMean(samples);
    const nfft = nextPow2(n);
    const re = new Float64Array(nfft);
    const im = new Float64Array(nfft);
    for (let i = 0; i < n; i++) { re[i] = x[i]; }
    fftInPlace(re, im);

    let energy = 0;
    for (let k = 1; k <= nfft / 2; k++) {
        const f = (k * sampleRate) / nfft;
        if (f < fmin || f > fmax) { continue; }
        let p = re[k] * re[k] + im[k] * im[k];
        if (opts.integrate) {
            const w = 2 * Math.PI * f;
            p /= w * w;
        }
        energy += (k === nfft / 2) ? p : 2 * p;
    }
    return Math.sqrt(energy / (n * nfft));
}

/**
 * Velocity RMS in mm/s from an acceleration waveform.
 * @param {'g'|'m/s2'} unit acceleration unit of the samples
 */
function velocityRmsFromAcceleration(samples, sampleRate, opts = {}) {
    const unit = opts.unit || 'g';
    let factor;
    if (unit === 'g') { factor = G; }
    else if (unit === 'm/s2') { factor = 1; }
    else { throw new RangeError('unit must be "g" or "m/s2"'); }
    const v = bandRms(samples, sampleRate, {
        fmin: opts.fmin == null ? 10 : opts.fmin,
        fmax: opts.fmax == null ? 1000 : opts.fmax,
        integrate: true
    });
    return v * factor * 1000; // m/s -> mm/s
}

/**
 * In-place inverse FFT (conjugate trick on fftInPlace), scaled by 1/n.
 */
function ifftInPlace(re, im) {
    const n = re.length;
    for (let i = 0; i < n; i++) { im[i] = -im[i]; }
    fftInPlace(re, im);
    for (let i = 0; i < n; i++) {
        re[i] /= n;
        im[i] = -im[i] / n;
    }
}

/**
 * Refine a spectral peak at bin k by fitting a parabola to the log amplitudes
 * of bin k and its neighbours (accurate for Hann-type windows). Falls back to
 * the bin itself at the spectrum edges or when a neighbour is zero.
 * @returns {{frequency:number, amplitude:number}}
 */
function interpolatePeak(spec, k) {
    const a = spec.amplitudes;
    if (k <= 0 || k >= a.length - 1 || !(a[k - 1] > 0 && a[k] > 0 && a[k + 1] > 0)) {
        return { frequency: spec.frequencies[k], amplitude: a[k] };
    }
    const y0 = Math.log(a[k - 1]), y1 = Math.log(a[k]), y2 = Math.log(a[k + 1]);
    const denom = y0 - 2 * y1 + y2;
    const d = denom === 0 ? 0 : (0.5 * (y0 - y2)) / denom;
    return { frequency: (k + d) * spec.resolution, amplitude: Math.exp(y1 - 0.25 * (y0 - y2) * d) };
}

module.exports = { G, WINDOWS, nextPow2, fftInPlace, ifftInPlace, spectrum, peaks, interpolatePeak, bandRms, velocityRmsFromAcceleration };
