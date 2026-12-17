'use strict';

/**
 * Trend tracking for a numeric feature (for example velocity RMS over days): an exponentially
 * weighted moving average and the least-squares slope over a sliding window. No Node-RED dependency.
 */

const HOUR_MS = 3600000;

/** Upper bound on the points kept per trend, so one topic cannot use unbounded memory. */
const MAX_POINTS = 10000;

/** Time in milliseconds from a number, a Date or a date string; null when it is none of those. */
function toTimeMs(value) {
    let t = null;
    if (typeof value === 'number') { t = value; }
    else if (value instanceof Date) { t = value.getTime(); }
    else if (typeof value === 'string' && value.trim() !== '') { t = Date.parse(value); }
    return Number.isFinite(t) ? t : null;
}

class Trend {
    /**
     * @param {object} [opts]
     * @param {number} [opts.maxPoints=50] most recent points kept for the slope (2 to MAX_POINTS)
     * @param {number} [opts.maxAgeMs=0] also drop points older than this many milliseconds (0 = no age limit)
     * @param {number} [opts.alpha=0.2] EWMA smoothing factor in (0, 1]; 1 follows the input, a small value smooths more
     */
    constructor(opts = {}) {
        const maxPoints = opts.maxPoints == null ? 50 : opts.maxPoints;
        const maxAgeMs = opts.maxAgeMs == null ? 0 : opts.maxAgeMs;
        const alpha = opts.alpha == null ? 0.2 : opts.alpha;
        if (!Number.isInteger(maxPoints) || maxPoints < 2 || maxPoints > MAX_POINTS) {
            throw new RangeError('maxPoints must be an integer from 2 to ' + MAX_POINTS);
        }
        if (typeof maxAgeMs !== 'number' || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) {
            throw new RangeError('maxAgeMs must be zero or a positive number');
        }
        if (typeof alpha !== 'number' || !(alpha > 0 && alpha <= 1)) {
            throw new RangeError('alpha must be greater than 0 and at most 1');
        }
        this.maxPoints = maxPoints;
        this.maxAgeMs = maxAgeMs;
        this.alpha = alpha;
        this.reset();
    }

    /** Forget all points and the smoothed value. */
    reset() {
        this.times = [];
        this.values = [];
        this.ewma = null;
    }

    /**
     * Add a value and return `{ value, ewma, slopePerHour, count }`.
     * `slopePerHour` is the least-squares slope of the points in the window, in value units per hour;
     * null until two points with different times are in the window. The EWMA covers every value since the
     * last reset, not only the window.
     *
     * @param {number} value
     * @param {number} timeMs time of the value in milliseconds, not earlier than the previous one
     */
    push(value, timeMs) {
        if (typeof value !== 'number' || !Number.isFinite(value)) { throw new TypeError('value must be a finite number'); }
        if (typeof timeMs !== 'number' || !Number.isFinite(timeMs)) { throw new TypeError('time must be a finite number of milliseconds'); }
        const last = this.times.length - 1;
        if (last >= 0 && timeMs < this.times[last]) { throw new RangeError('time must not be earlier than the previous value'); }

        this.times.push(timeMs);
        this.values.push(value);
        this.ewma = this.ewma === null ? value : this.alpha * value + (1 - this.alpha) * this.ewma;

        let drop = Math.max(0, this.times.length - this.maxPoints);
        if (this.maxAgeMs > 0) {
            while (drop < this.times.length - 1 && this.times[drop] < timeMs - this.maxAgeMs) { drop++; }
        }
        if (drop > 0) {
            this.times.splice(0, drop);
            this.values.splice(0, drop);
        }
        return { value, ewma: this.ewma, slopePerHour: this.slopePerHour(), count: this.values.length };
    }

    /** Least-squares slope in value units per hour, or null when it is not defined. */
    slopePerHour() {
        const n = this.values.length;
        if (n < 2) { return null; }
        const t0 = this.times[0];
        let sumT = 0, sumV = 0;
        for (let i = 0; i < n; i++) { sumT += (this.times[i] - t0) / HOUR_MS; sumV += this.values[i]; }
        const meanT = sumT / n, meanV = sumV / n;
        let sxy = 0, sxx = 0;
        for (let i = 0; i < n; i++) {
            const dt = (this.times[i] - t0) / HOUR_MS - meanT;
            sxy += dt * (this.values[i] - meanV);
            sxx += dt * dt;
        }
        return sxx > 0 ? sxy / sxx : null;
    }

    /** Plain object to keep in a context store; restore it with `Trend.fromJSON`. */
    toJSON() {
        return { ewma: this.ewma, times: this.times.slice(), values: this.values.slice() };
    }

    /**
     * A trend with the given options and the points of `data` (from `toJSON`). Malformed data gives an
     * empty trend; points beyond the window are dropped.
     */
    static fromJSON(data, opts) {
        const trend = new Trend(opts);
        if (!data || !Array.isArray(data.times) || !Array.isArray(data.values) || data.times.length !== data.values.length) {
            return trend;
        }
        const ok = data.times.every((t, i) => Number.isFinite(t) && Number.isFinite(data.values[i]) && (i === 0 || t >= data.times[i - 1]));
        if (!ok || !(data.ewma === null || Number.isFinite(data.ewma))) { return trend; }
        const from = Math.max(0, data.times.length - trend.maxPoints);
        trend.times = data.times.slice(from);
        trend.values = data.values.slice(from);
        trend.ewma = data.ewma;
        return trend;
    }
}

module.exports = { Trend, toTimeMs, HOUR_MS, MAX_POINTS };
