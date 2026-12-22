'use strict';

const { nextPow2, fftInPlace, ifftInPlace, spectrum } = require('./fft');

const DEFAULT_BAND = [500, 2000];

// Candidate bands for 'auto': these widths in Hz, half overlapping, from 500 Hz up to 10 kHz or just below
// Nyquist. Above 10 kHz a common accelerometer mounting no longer measures reliably.
const AUTO_WIDTHS = [1000, 2000, 4000];
const AUTO_LOW = 500;
const AUTO_HIGH = 10000;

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
 * The candidate band whose signal is the most impulsive (highest spectral kurtosis), given the FFT of n samples.
 * Repeated impacts, from a bearing defect or not, stand out this way in the band of the resonance they excite.
 * @returns {number[]|null} null when no candidate fits below Nyquist or the signal is empty
 */
function impulsiveBand(re, im, n, sampleRate) {
    const nfft = re.length;
    const top = Math.min(AUTO_HIGH, 0.98 * sampleRate / 2);
    let best = null;
    let highest = -Infinity;
    for (const width of AUTO_WIDTHS) {
        for (let lo = AUTO_LOW; lo + width <= top; lo += width / 2) {
            const first = Math.ceil((lo * nfft) / sampleRate);
            const last = Math.floor(((lo + width) * nfft) / sampleRate);
            // Shifting the band down to 0 Hz keeps its envelope and needs only a short inverse FFT.
            const size = nextPow2(last - first + 1);
            const a = new Float64Array(size);
            const b = new Float64Array(size);
            a.set(re.subarray(first, last + 1));
            b.set(im.subarray(first, last + 1));
            ifftInPlace(a, b);
            const used = Math.max(1, Math.floor((n * size) / nfft)); // without the zero padding
            let sum2 = 0, sum4 = 0;
            for (let i = 0; i < used; i++) {
                const power = a[i] * a[i] + b[i] * b[i];
                sum2 += power;
                sum4 += power * power;
            }
            const kurtosis = (used * sum4) / (sum2 * sum2);
            if (kurtosis > highest) {
                highest = kurtosis;
                best = [lo, lo + width];
            }
        }
    }
    return best;
}

/**
 * Envelope of a band-limited signal. One FFT pair does the band-pass and the
 * Hilbert transform: keep positive-frequency bins inside the band (doubled),
 * zero everything else, inverse FFT, take the magnitude.
 *
 * opts.band is [low, high] in Hz, or 'auto' for the most impulsive band of this signal.
 *
 * @returns {{envelope:number[], band:number[], warnings:string[]}}
 */
function envelope(samples, sampleRate, opts = {}) {
    const n = samples.length;
    if (n < 2) { throw new RangeError('need at least 2 samples'); }
    if (!(sampleRate > 0)) { throw new RangeError('sampleRate must be a positive number'); }
    const auto = opts.band === 'auto';
    let { band, warnings } = resolveBand(auto ? DEFAULT_BAND : opts.band || DEFAULT_BAND, sampleRate);

    let mean = 0;
    for (let i = 0; i < n; i++) { mean += samples[i]; }
    mean /= n;

    const nfft = nextPow2(n);
    const re = new Float64Array(nfft);
    const im = new Float64Array(nfft);
    for (let i = 0; i < n; i++) { re[i] = samples[i] - mean; }
    fftInPlace(re, im);
    if (auto) {
        const found = impulsiveBand(re, im, n, sampleRate);
        if (found) {
            band = found;
            warnings = [];
        } else {
            warnings.push('no band could be chosen automatically; using ' + band[0] + '-' + band[1] + ' Hz');
        }
    }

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
