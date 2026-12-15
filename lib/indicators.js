'use strict';

const { G } = require('./fft');

const RATIO_CAP = 1e6;

/** Half-width of the window searched around a target frequency. */
function searchHalfWidth(spec, freq) {
    return Math.max(2 * spec.resolution, 0.01 * freq);
}

function topFrequency(spec) {
    return spec.frequencies[spec.frequencies.length - 1];
}

/** Largest amplitude within freq ± halfWidth. */
function maxIn(spec, freq, halfWidth) {
    const res = spec.resolution;
    const kLo = Math.max(0, Math.ceil((freq - halfWidth) / res));
    const kHi = Math.min(spec.amplitudes.length - 1, Math.floor((freq + halfWidth) / res));
    let amp = 0;
    for (let k = kLo; k <= kHi; k++) {
        if (spec.amplitudes[k] > amp) { amp = spec.amplitudes[k]; }
    }
    return amp;
}

/**
 * Median amplitude around freq (± max(20 %, 10 bins)), excluding the search window.
 */
function background(spec, freq) {
    const res = spec.resolution;
    const hw = searchHalfWidth(spec, freq);
    const bw = Math.max(0.2 * freq, 10 * res);
    const kLo = Math.max(1, Math.ceil((freq - bw) / res));
    const kHi = Math.min(spec.amplitudes.length - 1, Math.floor((freq + bw) / res));
    const values = [];
    for (let k = kLo; k <= kHi; k++) {
        if (Math.abs(k * res - freq) > hw) { values.push(spec.amplitudes[k]); }
    }
    if (values.length === 0) { return 0; }
    values.sort((a, b) => a - b);
    const mid = values.length >> 1;
    return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

/**
 * Amplitude and background ratio at freq, or null when freq's search window
 * runs past the top of the spectrum.
 * @returns {{amp:number, ratio:number}|null}
 */
function ratioAt(spec, freq) {
    const hw = searchHalfWidth(spec, freq);
    if (freq + hw > topFrequency(spec)) { return null; }
    const amp = maxIn(spec, freq, hw);
    const bg = background(spec, freq);
    let ratio = 0;
    if (amp > 0) { ratio = bg > 0 ? Math.min(amp / bg, RATIO_CAP) : RATIO_CAP; }
    return { amp, ratio };
}

/**
 * Indicator for a defect frequency: amplitude, background ratio and the
 * number of consecutive harmonics (1x, 2x, ...) whose ratio >= threshold.
 * Returns null when the frequency cannot be resolved (search half-width
 * over freq / 2, or freq beyond the spectrum). `truncated` is true when
 * harmonics were cut short by the top of the spectrum.
 *
 * @returns {{freq:number, amp:number, ratio:number, harmonics:number, truncated:boolean}|null}
 */
function indicator(spec, freq, opts = {}) {
    const threshold = opts.threshold == null ? 3 : opts.threshold;
    const maxHarmonics = opts.maxHarmonics == null ? 4 : opts.maxHarmonics;
    if (!(freq > 0) || searchHalfWidth(spec, freq) > freq / 2) { return null; }
    const first = ratioAt(spec, freq);
    if (first === null) { return null; }

    let harmonics = 0;
    let truncated = false;
    for (let h = 1; h <= maxHarmonics; h++) {
        const r = h === 1 ? first : ratioAt(spec, h * freq);
        if (r === null) { truncated = true; break; }
        if (r.ratio < threshold) { break; }
        harmonics++;
    }
    return { freq, amp: first.amp, ratio: first.ratio, harmonics, truncated };
}

/**
 * 1X, 2X, 3X levels in mm/s RMS from an acceleration amplitude spectrum.
 * @param {'g'|'m/s2'} unit
 */
function shaftIndicators(spec, shaftHz, unit = 'g') {
    let factor;
    if (unit === 'g') { factor = G; }
    else if (unit === 'm/s2') { factor = 1; }
    else { throw new RangeError('unit must be "g" or "m/s2"'); }
    const level = n => {
        const f = n * shaftHz;
        const hw = searchHalfWidth(spec, f);
        if (f + hw > topFrequency(spec)) { return 0; }
        const a = maxIn(spec, f, hw);
        return ((a * factor) / (2 * Math.PI * f)) * 1000 / Math.SQRT2;
    };
    const x1 = level(1), x2 = level(2), x3 = level(3);
    return { x1, x2, x3, x2_x1: x1 > 0 ? x2 / x1 : 0 };
}

module.exports = { RATIO_CAP, searchHalfWidth, maxIn, background, ratioAt, indicator, shaftIndicators };
