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

function windowOf(name) {
    const win = Object.hasOwn(WINDOWS, name) ? WINDOWS[name] : null;
    if (!win) { throw new RangeError('unknown window: ' + name); }
    return win;
}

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
 * @returns {{frequencies:number[], amplitudes:number[], resolution:number, nfft:number, window:string}}
 */
function spectrum(samples, sampleRate, opts = {}) {
    const n = samples.length;
    if (n < 2) { throw new RangeError('need at least 2 samples'); }
    if (!(sampleRate > 0)) { throw new RangeError('sampleRate must be a positive number'); }
    const windowName = opts.window || 'hann';
    const win = windowOf(windowName);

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
    return { frequencies, amplitudes, resolution: sampleRate / nfft, nfft, window: windowName };
}

/**
 * Pick the largest local maxima of a spectrum. Returned peaks are refined
 * with interpolatePeak(), so an off-bin tone reports its estimated
 * frequency and amplitude instead of the nearest bin values.
 */
function peaks(spec, count = 5, opts = {}) {
    const { amplitudes } = spec;
    const minFreq = opts.minFrequency || 0;
    if (!(count > 0)) { return []; }
    // Keep only the strongest refined peaks in a small min-heap. Selection
    // and minFrequency use refined values, so the order cannot depend on
    // `count`, and the candidate list stays tiny on large spectra. Ties go
    // to the lower frequency, in the heap and in the final sort.
    const weaker = (x, y) => x.amplitude < y.amplitude
        || (x.amplitude === y.amplitude && x.frequency > y.frequency);
    const heap = [];
    const heapPush = p => {
        heap.push(p);
        let i = heap.length - 1;
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (!weaker(heap[i], heap[parent])) { break; }
            const t = heap[parent]; heap[parent] = heap[i]; heap[i] = t;
            i = parent;
        }
    };
    const heapReplaceRoot = p => {
        heap[0] = p;
        let i = 0;
        for (;;) {
            const left = 2 * i + 1;
            const right = left + 1;
            let smallest = i;
            if (left < heap.length && weaker(heap[left], heap[smallest])) { smallest = left; }
            if (right < heap.length && weaker(heap[right], heap[smallest])) { smallest = right; }
            if (smallest === i) { break; }
            const t = heap[i]; heap[i] = heap[smallest]; heap[smallest] = t;
            i = smallest;
        }
    };
    for (let k = 1; k < amplitudes.length - 1; k++) {
        if (!(amplitudes[k] > amplitudes[k - 1] && amplitudes[k] >= amplitudes[k + 1])) { continue; }
        const p = interpolatePeak(spec, k);
        if (p.frequency < minFreq) { continue; }
        if (heap.length < count) { heapPush(p); }
        else if (count > 0 && weaker(heap[0], p)) { heapReplaceRoot(p); }
    }
    return heap.sort((a, b) => (b.amplitude - a.amplitude) || (a.frequency - b.frequency));
}

/**
 * Band-limited RMS of a signal, computed in the frequency domain
 * (Parseval, corrected for the energy of the window). Optionally integrates (divides each bin by 2*pi*f,
 * e.g. acceleration to velocity) or differentiates (multiplies each bin by 2*pi*f,
 * e.g. displacement to velocity).
 *
 * @param {number[]} samples
 * @param {number} sampleRate Hz
 * @param {object} opts
 * @param {number} [opts.fmin=0] lower band edge, Hz (inclusive)
 * @param {number} [opts.fmax=Nyquist] upper band edge, Hz (inclusive)
 * @param {boolean} [opts.integrate=false] integrate once, e.g. acceleration to velocity RMS
 * @param {boolean} [opts.differentiate=false] differentiate once, e.g. displacement to velocity RMS
 * @param {'rectangular'|'hann'|'hamming'|'blackman'} [opts.window='rectangular'] 'hann' keeps the leakage of a record
 *   that is not a whole number of cycles near its line, where integrating and differentiating hardly change its weight
 * @returns {number} RMS in input units (input units * s when integrating, input units / s when differentiating)
 */
function bandRms(samples, sampleRate, opts = {}) {
    const tr = transform(samples, sampleRate, opts.window || 'rectangular');
    const nyq = sampleRate / 2;
    const fmin = opts.fmin == null ? 0 : opts.fmin;
    const fmax = opts.fmax == null ? Infinity : opts.fmax;
    if (!(fmin < fmax)) { throw new RangeError('fmin must be lower than fmax'); }
    if (!(fmin < nyq)) {
        throw new RangeError('fmin ' + fmin + ' Hz is at or above Nyquist ' + nyq + ' Hz; lower the band or raise the sample rate');
    }
    if (opts.integrate && opts.differentiate) { throw new RangeError('integrate and differentiate cannot both be set'); }
    const order = opts.integrate ? -1 : opts.differentiate ? 1 : 0;
    return Math.sqrt(bandEnergy(tr, sampleRate, fmin, Math.min(fmax, nyq), order) / (tr.energy * tr.nfft));
}

/** Mean-removed, windowed, zero-padded FFT shared by the band RMS functions; energy is the sum of the squared window. */
function transform(samples, sampleRate, window) {
    const n = samples.length;
    if (n < 2) { throw new RangeError('need at least 2 samples'); }
    if (!(sampleRate > 0)) { throw new RangeError('sampleRate must be a positive number'); }
    const x = removeMean(samples);
    const nfft = nextPow2(n);
    const re = new Float64Array(nfft);
    const im = new Float64Array(nfft);
    const win = windowOf(window);
    let energy = 0;
    for (let i = 0; i < n; i++) {
        const w = win.fn(i, n);
        re[i] = x[i] * w;
        energy += w * w;
    }
    // Hann and Blackman are zero at both ends, so nothing is left of two samples (Blackman only by rounding).
    if (energy < Number.EPSILON) {
        throw new RangeError('the ' + window + ' window is zero at all ' + n + ' samples; use more samples or the rectangular window');
    }
    fftInPlace(re, im);
    return { re, im, energy, nfft };
}

/**
 * Sum of single-sided bin powers with fmin <= f <= fmax (DC excluded). Each bin power is
 * weighted by (2*pi*f)^(2*order): order -1 integrates, 0 leaves it, +1 differentiates.
 */
function bandEnergy(tr, sampleRate, fmin, fmax, order = 0) {
    const { re, im, nfft } = tr;
    let energy = 0;
    for (let k = 1; k <= nfft / 2; k++) {
        const f = (k * sampleRate) / nfft;
        if (f < fmin || f > fmax) { continue; }
        let p = re[k] * re[k] + im[k] * im[k];
        if (order !== 0) {
            const w = 2 * Math.PI * f;
            p = order < 0 ? p / (w * w) : p * (w * w);
        }
        energy += (k === nfft / 2) ? p : 2 * p;
    }
    return energy;
}

/** Most bands one message may ask for; each band is a pass over the spectrum. */
const MAX_BANDS = 64;

/**
 * Validate a list of frequency bands. Each band is `{ name, fromHz, toHz }` or, relative to the
 * running speed, `{ name, fromOrder, toOrder }` (orders of the shaft frequency).
 * Returns null when valid, or an error message.
 */
function validateBands(bands) {
    if (!Array.isArray(bands)) { return 'bands must be an array of { name, fromHz, toHz }'; }
    if (bands.length > MAX_BANDS) { return 'at most ' + MAX_BANDS + ' bands are allowed, got ' + bands.length; }
    for (let i = 0; i < bands.length; i++) {
        const b = bands[i];
        const label = 'band ' + (i + 1);
        if (b === null || typeof b !== 'object') { return label + ' must be an object'; }
        const orders = b.fromOrder != null || b.toOrder != null;
        const lo = orders ? b.fromOrder : b.fromHz;
        const hi = orders ? b.toOrder : b.toHz;
        const keys = orders ? 'fromOrder and toOrder' : 'fromHz and toHz';
        if (typeof lo !== 'number' || typeof hi !== 'number' || !Number.isFinite(lo) || !Number.isFinite(hi)) {
            return label + ': ' + keys + ' must be finite numbers';
        }
        if (lo < 0) { return label + ': ' + keys + ' must not be negative'; }
        if (!(lo < hi)) { return label + ': ' + (orders ? 'fromOrder must be lower than toOrder' : 'fromHz must be lower than toHz'); }
    }
    return null;
}

/**
 * RMS of several frequency bands of a signal from a single FFT (rectangular window, Parseval),
 * in input units. Band edges are inclusive, the DC bin is excluded, and a band reaching past
 * Nyquist is cut at Nyquist (a band entirely above it has rms 0). Bands may overlap.
 *
 * @param {number[]} samples
 * @param {number} sampleRate Hz
 * @param {Array<{name?:string, fromHz?:number, toHz?:number, fromOrder?:number, toOrder?:number}>} bands
 * @param {object} [opts]
 * @param {number} [opts.shaftHz] running speed in Hz, required for bands given in orders
 * @returns {Array<{name:string, fromHz:number, toHz:number, rms:number}>} order bands also carry fromOrder and toOrder
 */
function bandsRms(samples, sampleRate, bands, opts = {}) {
    const err = validateBands(bands);
    if (err) { throw new RangeError(err); }
    const tr = transform(samples, sampleRate, 'rectangular');
    const nyq = sampleRate / 2;
    return bands.map((b, i) => {
        const name = b.name == null || b.name === '' ? 'band' + (i + 1) : String(b.name);
        let out;
        if (b.fromOrder != null || b.toOrder != null) {
            const shaftHz = opts.shaftHz;
            if (!(typeof shaftHz === 'number' && Number.isFinite(shaftHz) && shaftHz > 0)) {
                throw new RangeError('band "' + name + '" is given in orders and needs the running speed (msg.rpm)');
            }
            out = { name, fromOrder: b.fromOrder, toOrder: b.toOrder, fromHz: b.fromOrder * shaftHz, toHz: b.toOrder * shaftHz };
        } else {
            out = { name, fromHz: b.fromHz, toHz: b.toHz };
        }
        const hi = Math.min(out.toHz, nyq);
        out.rms = out.fromHz > hi ? 0 : Math.sqrt(bandEnergy(tr, sampleRate, out.fromHz, hi) / (tr.energy * tr.nfft));
        return out;
    });
}

/** Default velocity RMS band in Hz. */
const VELOCITY_BAND = [10, 1000];

/**
 * Validate a velocity RMS band [fmin, fmax] in Hz and cut the upper edge at Nyquist
 * (same rules as envelope.resolveBand). Missing edges default to VELOCITY_BAND.
 * @returns {{band:number[], warnings:string[]}} the effective band and any warnings
 */
function resolveVelocityBand(fmin, fmax, sampleRate) {
    const sr = Number(sampleRate);
    if (!Number.isFinite(sr) || sr <= 0) { throw new RangeError('sampleRate must be a finite positive number'); }
    const lo = fmin == null ? VELOCITY_BAND[0] : Number(fmin);
    let hi = fmax == null ? VELOCITY_BAND[1] : Number(fmax);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo < 0) {
        throw new RangeError('velocity band edges must be non-negative numbers');
    }
    if (!(lo < hi)) { throw new RangeError('velocity band fmin must be lower than fmax'); }
    const warnings = [];
    const nyquist = sr / 2;
    if (hi > nyquist) {
        warnings.push('velocity band high ' + hi + ' Hz clamped to Nyquist ' + nyquist + ' Hz');
        hi = nyquist;
    }
    if (!(lo < hi)) {
        throw new RangeError('velocity band low ' + lo + ' Hz is at or above Nyquist ' + nyquist +
            ' Hz; lower the velocity band or raise the sample rate');
    }
    return { band: [lo, hi], warnings };
}

/**
 * Velocity RMS in mm/s from an acceleration waveform. The upper band edge is cut at
 * Nyquist; use resolveVelocityBand() to get the effective band and a warning.
 * @param {'g'|'m/s2'} unit acceleration unit of the samples
 * @param {string} [opts.window='rectangular'] see bandRms
 */
function velocityRmsFromAcceleration(samples, sampleRate, opts = {}) {
    const unit = opts.unit || 'g';
    let factor;
    if (unit === 'g') { factor = G; }
    else if (unit === 'm/s2') { factor = 1; }
    else { throw new RangeError('unit must be "g" or "m/s2"'); }
    const { band } = resolveVelocityBand(opts.fmin, opts.fmax, sampleRate);
    const v = bandRms(samples, sampleRate, { fmin: band[0], fmax: band[1], integrate: true, window: opts.window });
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
 * the bin itself at the spectrum edges, when a neighbour is zero, and when
 * DC or Nyquist would be used as a neighbour. A rectangular spectrum is
 * not refined: its neighbouring bins can be separate resolved tones, so
 * the bin measurement is the honest answer there.
 * `refined` is false on every fallback, so callers can tell a skipped fit
 * from an accepted one.
 * @returns {{frequency:number, amplitude:number, refined:boolean}}
 */
function interpolatePeakDetailed(spec, k) {
    const a = spec.amplitudes;
    const bin = { frequency: spec.frequencies[k], amplitude: a[k], refined: false };
    // A neighbour under 1% of the peak carries no shape information
    // (an exact-bin tone under a rectangular window), so keep the bin.
    if (k <= 1 || k >= a.length - 2 || !(a[k - 1] > 0 && a[k] > 0 && a[k + 1] > 0)
        || spec.window === 'rectangular'
        || a[k - 1] < 0.01 * a[k] || a[k + 1] < 0.01 * a[k]) {
        return bin;
    }
    const y0 = Math.log(a[k - 1]), y1 = Math.log(a[k]), y2 = Math.log(a[k + 1]);
    const denom = y0 - 2 * y1 + y2;
    const d = denom === 0 ? 0 : (0.5 * (y0 - y2)) / denom;
    if (!(Number.isFinite(d) && Math.abs(d) <= 0.5)) { return bin; }
    const amplitude = Math.exp(y1 - 0.25 * (y0 - y2) * d);
    if (!Number.isFinite(amplitude)) { return bin; }
    return { frequency: (k + d) * spec.resolution, amplitude, refined: true };
}

/** @returns {{frequency:number, amplitude:number}} */
function interpolatePeak(spec, k) {
    const p = interpolatePeakDetailed(spec, k);
    return { frequency: p.frequency, amplitude: p.amplitude };
}

/**
 * RMS average of the spectra of half-overlapping segments that together cover the whole signal.
 * A signal shorter than 1.5 segments gives one plain spectrum.
 *
 * @param {number} length segment length in samples
 */
function averagedSpectrum(samples, sampleRate, length, opts) {
    if (!(Number.isInteger(length) && length >= 2)) { throw new RangeError('segment length must be an integer of at least 2'); }
    if (samples.length < 1.5 * length) { return spectrum(samples, sampleRate, opts); }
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

module.exports = { G, WINDOWS, nextPow2, fftInPlace, ifftInPlace, spectrum, averagedSpectrum, peaks, interpolatePeak, interpolatePeakDetailed, bandRms, bandsRms, validateBands, MAX_BANDS, VELOCITY_BAND, resolveVelocityBand, velocityRmsFromAcceleration };
