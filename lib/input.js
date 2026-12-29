'use strict';

const { toTimeMs } = require('./trend');

/** Default upper bound on the number of input samples. */
const MAX_SAMPLES = 1048576;

/**
 * Turn an input value into a plain array of finite numbers.
 * Accepts arrays, typed arrays and Buffers of numbers.
 * Throws a descriptive error otherwise.
 */
function toSamples(value, opts) {
    const maxLength = (opts && opts.maxLength) || MAX_SAMPLES;
    if (value == null) { throw new TypeError('input is missing'); }
    const isArray = Array.isArray(value);
    if (!isArray && !(ArrayBuffer.isView(value) && !(value instanceof DataView))) {
        throw new TypeError('input must be an array of numbers');
    }
    if (value.length > maxLength) {
        throw new RangeError('input has ' + value.length + ' samples; the limit is ' + maxLength + ' (raise it with vibrationMaxSamples in settings.js)');
    }
    const arr = isArray ? value : Array.from(value);
    if (arr.length === 0) { throw new RangeError('input array is empty'); }
    const out = new Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
        const v = typeof arr[i] === 'string' && arr[i].trim() !== '' ? Number(arr[i]) : arr[i];
        if (typeof v !== 'number' || !Number.isFinite(v)) {
            throw new TypeError('input[' + i + '] is not a finite number');
        }
        out[i] = v;
    }
    return out;
}

/** Sensor axes a message can carry together, as { x: [...], y: [...], z: [...] }. */
const AXES = ['x', 'y', 'z'];

/** What fn returns for each axis that the value has, or null when it has none. An error names its axis. */
function eachAxis(value, fn) {
    const names = AXES.filter(axis => value[axis] != null);
    if (names.length === 0) { return null; }
    const out = {};
    for (const axis of names) {
        try { out[axis] = fn(value[axis]); }
        catch (err) {
            err.message = axis + ': ' + err.message;
            throw err;
        }
    }
    return out;
}

/** Samples of each axis when the value is an object with x, y or z, otherwise null. The limit applies to each axis. */
function toAxes(value, opts) {
    if (value == null || typeof value !== 'object' || Array.isArray(value) || ArrayBuffer.isView(value)) { return null; }
    return eachAxis(value, samples => toSamples(samples, opts));
}

/** Input length limit from settings.js: a positive integer, otherwise the default. */
function resolveMaxSamples(value) {
    return Number.isInteger(value) && value > 0 ? value : MAX_SAMPLES;
}

/** Resolve the sample rate: msg.sampleRate wins over the node setting. */
function resolveSampleRate(msg, configured) {
    const raw = msg && msg.sampleRate != null ? msg.sampleRate : configured;
    const sr = Number(raw);
    if (!Number.isFinite(sr) || sr <= 0) {
        throw new RangeError('sample rate must be a positive number (set it on the node or in msg.sampleRate)');
    }
    return sr;
}

/** Time of a message in milliseconds: msg.timestamp when there is one, else now. */
function resolveTimeMs(msg) {
    const time = msg.timestamp == null ? Date.now() : toTimeMs(msg.timestamp);
    if (time === null) { throw new TypeError('msg.timestamp is not a time (a number of milliseconds, a Date or a date string)'); }
    return time;
}

/** Number from a config value; blank or missing gives the fallback. */
function num(v, fallback) { return v === '' || v == null ? fallback : Number(v); }

function round(value, digits) {
    if (typeof value !== 'number' || !Number.isFinite(value) || digits == null || digits < 0) { return value; }
    const f = Math.pow(10, digits);
    return Math.round(value * f) / f;
}

/** Round every finite number inside plain objects and arrays (returns a copy). */
function roundDeep(value, digits) {
    if (digits == null) { return value; }
    if (Array.isArray(value)) { return value.map(v => roundDeep(v, digits)); }
    if (value && typeof value === 'object') {
        const out = {};
        for (const key of Object.keys(value)) { out[key] = roundDeep(value[key], digits); }
        return out;
    }
    return round(value, digits);
}

/** Most topics a node remembers for change detection. */
const MAX_TOPICS = 1000;

/**
 * Store `value` for `key` in a Map used as per-topic memory, keeping at most `max` keys: when a new key
 * would go over the limit, the key seen least recently is forgotten (it then counts as new again).
 */
function rememberTopic(map, key, value, max = MAX_TOPICS) {
    map.delete(key);
    map.set(key, value);
    while (map.size > max) { map.delete(map.keys().next().value); }
}

module.exports = { MAX_TOPICS, rememberTopic, MAX_SAMPLES, resolveMaxSamples, toSamples, eachAxis, toAxes, resolveSampleRate, resolveTimeMs, num, round, roundDeep };
