'use strict';

const { nextPow2, fftInPlace, ifftInPlace, spectrum } = require('./fft');

const DEFAULT_BAND = [500, 2000];

/**
 * Validate a [low, high] band in Hz and clamp the high edge to Nyquist.
 * @returns {{band:number[], warnings:string[]}}
 */
function resolveBand(band, sampleRate) {
    if (!Array.isArray(band) || band.length !== 2) {
        throw new RangeError('band must be [low, high] in Hz');
    }
    let lo = Number(band[0]);
    let hi = Number(band[1]);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo < 0) {
        throw new RangeError('band edges must be non-negative numbers');
    }
    if (!(lo < hi)) { throw new RangeError('band low must be lower than band high'); }
    const warnings = [];
    const nyquist = sampleRate / 2;
    if (hi > nyquist) {
        warnings.push('band high ' + hi + ' Hz clamped to Nyquist ' + nyquist + ' Hz');
        hi = nyquist;
    }
    if (!(lo < hi)) {
        throw new RangeError('band low ' + lo + ' Hz is at or above Nyquist ' + nyquist + ' Hz; lower the envelope band or raise the sample rate');
    }
    return { band: [lo, hi], warnings };
}

/**
 * Envelope of a band-limited signal. One FFT pair does the band-pass and the
 * Hilbert transform: keep positive-frequency bins inside the band (doubled),
 * zero everything else, inverse FFT, take the magnitude.
 *
 * @returns {{envelope:number[], band:number[], warnings:string[]}}
 */
function envelope(samples, sampleRate, opts = {}) {
    const n = samples.length;
    if (n < 2) { throw new RangeError('need at least 2 samples'); }
    if (!(sampleRate > 0)) { throw new RangeError('sampleRate must be a positive number'); }
    const { band, warnings } = resolveBand(opts.band || DEFAULT_BAND, sampleRate);

    let mean = 0;
    for (let i = 0; i < n; i++) { mean += samples[i]; }
    mean /= n;

    const nfft = nextPow2(n);
    const re = new Float64Array(nfft);
    const im = new Float64Array(nfft);
    for (let i = 0; i < n; i++) { re[i] = samples[i] - mean; }
    fftInPlace(re, im);

    const half = nfft / 2;
    let kept = 0;
    for (let k = 0; k < nfft; k++) {
        const f = (k * sampleRate) / nfft;
        if (k > 0 && k < half && f >= band[0] && f <= band[1]) {
            re[k] *= 2;
            im[k] *= 2;
            kept++;
        } else {
            re[k] = 0;
            im[k] = 0;
        }
    }
    if (kept === 0) { warnings.push('band contains no FFT bins; widen the band or use a longer record'); }
    ifftInPlace(re, im);

    const env = new Array(n);
    for (let i = 0; i < n; i++) { env[i] = Math.hypot(re[i], im[i]); }
    return { envelope: env, band, warnings };
}

/** RMS average of the spectra of half-overlapping segments that together cover the whole signal. */
function averagedSpectrum(samples, sampleRate, length, opts) {
    const last = samples.length - length;
    const steps = Math.ceil(last / (length / 2));
    let spec, power;
    for (let i = 0; i <= steps; i++) {
        const start = Math.round((i * last) / steps);
        spec = spectrum(samples.slice(start, start + length), sampleRate, opts);
        power = power || new Float64Array(spec.amplitudes.length);
        for (let k = 0; k < power.length; k++) { power[k] += spec.amplitudes[k] ** 2; }
    }
    spec.amplitudes = Array.from(power, p => Math.sqrt(p / (steps + 1)));
    return spec;
}

/**
 * Amplitude spectrum of the envelope (mean removed), same shape as spectrum()
 * plus the effective band and any warnings.
 *
 * With opts.segmentLength (samples), a signal of at least 1.5 segments gives the
 * average over segments: the noise floor gets smoother instead of lower.
 */
function envelopeSpectrum(samples, sampleRate, opts = {}) {
    const length = opts.segmentLength;
    if (length != null && !(Number.isInteger(length) && length >= 2)) {
        throw new RangeError('segmentLength must be an integer of at least 2');
    }
    const e = envelope(samples, sampleRate, opts);
    const window = { window: opts.window || 'hann' };
    const spec = length != null && e.envelope.length >= 1.5 * length
        ? averagedSpectrum(e.envelope, sampleRate, length, window)
        : spectrum(e.envelope, sampleRate, window);
    return Object.assign(spec, { band: e.band, warnings: e.warnings });
}

module.exports = { DEFAULT_BAND, resolveBand, envelope, envelopeSpectrum };
