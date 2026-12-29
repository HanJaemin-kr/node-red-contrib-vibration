'use strict';

/**
 * Output shaping for storage and charting: flat numeric objects for time-series databases
 * (InfluxDB), {x, y} series for chart widgets (Dashboard 2) and one document per result (MongoDB).
 * No Node-RED dependency.
 */

const { version } = require('../package.json');
const { resolveTimeMs } = require('./input');

const FORMATS = ['object', 'flat', 'series', 'document'];

/** Spectrum bins in a document: the default and the most that can be set. */
const DEFAULT_BINS = 500;
const MAX_BINS = 10000;

/** Severity as a number so it can be stored and charted: 0 none, 1 medium, 2 high. */
const LEVELS = { medium: 1, high: 2 };
const ALL_FAULTS = ['outer-race', 'inner-race', 'ball', 'cage', 'unbalance', 'misalignment'];

function put(out, key, value) {
    if (typeof value === 'number' && Number.isFinite(value)) { out[key] = value; }
}

function putPeaks(out, prefix, peaks, withOrder) {
    (peaks || []).forEach((p, i) => {
        const n = prefix + (i + 1);
        put(out, n + '_freq', p.frequency);
        if (withOrder) { put(out, n + '_order', p.order); }
        put(out, n + '_amp', p.amplitude);
    });
}

/** Flat numeric fields of a `vibration-features` result. */
function flatFeatures(result) {
    const out = {};
    for (const key of Object.keys(result)) { put(out, key, result[key]); }
    if (Array.isArray(result.velocityBand)) {
        put(out, 'velocityBandLow', result.velocityBand[0]);
        put(out, 'velocityBandHigh', result.velocityBand[1]);
    }
    return out;
}

/** Flat numeric fields of a `vibration-fft` or `vibration-envelope` result. */
function flatSpectrum(result) {
    const out = {};
    put(out, 'sampleRate', result.sampleRate);
    put(out, 'nfft', result.nfft);
    put(out, 'resolution', result.resolution);
    if (Array.isArray(result.band)) {
        put(out, 'bandLow', result.band[0]);
        put(out, 'bandHigh', result.band[1]);
    }
    putPeaks(out, 'peak', result.peaks, false);
    return out;
}

/** Flat numeric fields of a `vibration-diagnose` result; those of a single axis start with its name: x_BPFO_ratio. */
function flatDiagnosis(result) {
    const out = {};
    if (result.axes) {
        for (const axis of Object.keys(result.axes)) {
            const flat = flatDiagnosis(result.axes[axis]);
            for (const key of Object.keys(flat)) { out[axis + '_' + key] = flat[key]; }
        }
        putFindings(out, result.findings);
        return out;
    }
    put(out, 'speedHz', result.speed.hz);
    put(out, 'speedRpm', result.speed.rpm);
    for (const key of Object.keys(result.shaft)) { put(out, key, result.shaft[key]); }
    if (result.envelope) {
        put(out, 'bandLow', result.envelope.band[0]);
        put(out, 'bandHigh', result.envelope.band[1]);
        putPeaks(out, 'envPeak', result.envelope.peaks, true);
    }
    for (const name of Object.keys(result.bearing || {})) {
        const ind = result.bearing[name];
        if (!ind) { continue; }
        put(out, name + '_ratio', ind.ratio);
        put(out, name + '_amp', ind.amp);
        put(out, name + '_harmonics', ind.harmonics);
    }
    putFindings(out, result.findings);
    return out;
}

function putFindings(out, findings) {
    if (!findings) { return; }
    let worst = 0;
    for (const fault of ALL_FAULTS) { out[levelField(fault)] = 0; }
    for (const f of findings) {
        const level = LEVELS[f.confidence] || 0;
        out[levelField(f.fault)] = Math.max(out[levelField(f.fault)] || 0, level);
        worst = Math.max(worst, level);
    }
    out.findingCount = findings.length;
    out.worstLevel = worst;
}

/** Tags for a time-series database from msg.topic, or null unless it is a non-empty string, number or boolean. */
function tagsFromTopic(topic) {
    const ok = typeof topic === 'string' ? topic !== '' : typeof topic === 'number' || typeof topic === 'boolean';
    return ok ? { topic: String(topic) } : null;
}

/**
 * Add `topic` to msg.tags, keeping tags set earlier in the flow (an existing `topic` tag wins).
 * Leaves msg untouched when there is no usable topic.
 */
function setTags(msg) {
    const tags = tagsFromTopic(msg.topic);
    if (!tags) { return; }
    const existing = msg.tags && typeof msg.tags === 'object' && !Array.isArray(msg.tags) ? msg.tags : {};
    msg.tags = Object.assign(tags, existing);
}

/** Field name of a fault level, safe to use unquoted in InfluxQL: level_outer_race. */
function levelField(fault) { return 'level_' + fault.replace(/-/g, '_'); }

/** Index one past the last bin at or below maxFrequency (all bins when maxFrequency is null). */
function spectrumEnd(spec, maxFrequency) {
    if (maxFrequency == null) { return spec.frequencies.length; }
    const end = spec.frequencies.findIndex(f => f > maxFrequency);
    return end === -1 ? spec.frequencies.length : end;
}

/** `[{ x: frequency, y: amplitude }]` up to maxFrequency; `round` is applied to both values. */
function spectrumSeries(spec, maxFrequency, round) {
    const end = spectrumEnd(spec, maxFrequency);
    const out = new Array(end);
    for (let i = 0; i < end; i++) { out[i] = { x: round(spec.frequencies[i]), y: round(spec.amplitudes[i]) }; }
    return out;
}

/**
 * `[{ frequency, amplitude }]` up to maxFrequency with at most maxBins entries. When there are more bins,
 * each entry is the largest of a group of neighbouring bins, at its own frequency.
 */
function spectrumBins(spec, maxFrequency, maxBins, round) {
    if (!Number.isInteger(maxBins) || maxBins < 1 || maxBins > MAX_BINS) {
        throw new RangeError('the number of spectrum bins must be a whole number from 1 to ' + MAX_BINS);
    }
    const end = spectrumEnd(spec, maxFrequency);
    const count = Math.min(end, maxBins);
    const out = new Array(count);
    for (let g = 0; g < count; g++) {
        const from = Math.floor(g * end / count), to = Math.floor((g + 1) * end / count);
        let top = from;
        for (let i = from + 1; i < to; i++) { if (spec.amplitudes[i] > spec.amplitudes[top]) { top = i; } }
        out[g] = { frequency: round(spec.frequencies[top]), amplitude: round(spec.amplitudes[top]) };
    }
    return out;
}

/** Time of a message as a Date, for `ts` of a document. */
function documentTime(msg) {
    const ts = new Date(resolveTimeMs(msg));
    if (Number.isNaN(ts.getTime())) { throw new RangeError('msg.timestamp is outside the range of a Date'); }
    return ts;
}

/**
 * One document per result, ready for a document database: `{ ts, topic, meta, <name>: result }`. `meta` holds what
 * stays the same from message to message, so it can be the `metaField` of a MongoDB time series collection.
 *
 * @param {string} name 'features', 'fft', 'envelope' or 'diagnose'
 * @param {object} result
 * @param {object} source
 * @param {Date} source.ts from documentTime
 * @param {*} [source.topic] msg.topic; left out unless it is a non-empty string, number or boolean
 * @param {number} [source.sampleRate]
 * @param {string} [source.unit]
 */
function toDocument(name, result, { ts, topic, sampleRate, unit }) {
    const tags = tagsFromTopic(topic);
    const meta = Object.assign({}, tags, { node: 'vibration-' + name });
    put(meta, 'sampleRate', sampleRate);
    if (typeof unit === 'string' && unit !== '') { meta.unit = unit; }
    meta.version = version;
    return Object.assign({ ts }, tags, { meta, [name]: result });
}

/** Flat trend fields for a time-series database; non-finite values are omitted. */
function flatTrend(result) {
    const out = {};
    put(out, 'value', result.value);
    put(out, 'ewma', result.ewma);
    put(out, 'slopePerHour', result.slopePerHour);
    put(out, 'count', result.count);
    return out;
}

/** Validated output format name; unknown or missing values mean 'object'. */
function resolveFormat(value, allowed) {
    return allowed.indexOf(value) !== -1 ? value : 'object';
}

module.exports = { FORMATS, DEFAULT_BINS, MAX_BINS, flatFeatures, flatSpectrum, flatDiagnosis, flatTrend, tagsFromTopic, setTags, levelField, spectrumEnd, spectrumSeries, spectrumBins, documentTime, toDocument, resolveFormat };
