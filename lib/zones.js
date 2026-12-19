'use strict';

/**
 * Zone (severity) presets.
 *
 * IMPORTANT
 * - The boundary values below are the values commonly cited in industry
 *   literature and instrument manuals for the named documents. They are NOT
 *   copied from the standards and have NOT been verified against the
 *   original texts. Check them against your own licensed copy, or against
 *   your site's own alarm policy, before relying on them.
 * - `status` reflects the document status known when this file was written
 *   (see STATUS_AS_OF). Standards get revised; open a PR if one is out of date.
 * - A preset whose class has `boundaries: null` ships no values: the user
 *   must enter custom boundaries for it.
 *
 * Every boundary triple is [A/B, B/C, C/D] in the preset's `unit`.
 */

const STATUS_AS_OF = '2026-12';

const PRESETS = [
    {
        id: 'iso20816-3-2022',
        label: 'ISO 20816-3:2022',
        status: 'current',
        note: 'Revision in progress (Edition 2). Velocity boundaries are commonly cited as unchanged from ISO 10816-3:2009.',
        measurement: 'Broadband velocity RMS on non-rotating parts (typically 10–1000 Hz)',
        unit: 'mm/s',
        classes: [
            { id: 'group1-rigid', label: 'Group 1 (large), rigid support', boundaries: [2.3, 4.5, 7.1] },
            { id: 'group1-flexible', label: 'Group 1 (large), flexible support', boundaries: [3.5, 7.1, 11.0] },
            { id: 'group2-rigid', label: 'Group 2 (medium), rigid support', boundaries: [1.4, 2.8, 4.5] },
            { id: 'group2-flexible', label: 'Group 2 (medium), flexible support', boundaries: [2.3, 4.5, 7.1] }
        ]
    },
    {
        id: 'iso20816-3-ed2',
        label: 'ISO 20816-3 Edition 2',
        status: 'draft',
        note: 'No values bundled. Enter the boundaries from your copy of the document.',
        measurement: 'Broadband velocity RMS on non-rotating parts',
        unit: 'mm/s',
        classes: [
            { id: 'group1-rigid', label: 'Group 1 (large), rigid support', boundaries: null },
            { id: 'group1-flexible', label: 'Group 1 (large), flexible support', boundaries: null },
            { id: 'group2-rigid', label: 'Group 2 (medium), rigid support', boundaries: null },
            { id: 'group2-flexible', label: 'Group 2 (medium), flexible support', boundaries: null }
        ]
    },
    {
        id: 'iso10816-3-2009',
        label: 'ISO 10816-3:2009',
        status: 'withdrawn',
        supersededBy: 'ISO 20816-3:2022',
        note: 'Withdrawn in 2022. Kept for sites whose specifications still reference it.',
        measurement: 'Broadband velocity RMS on non-rotating parts (typically 10–1000 Hz)',
        unit: 'mm/s',
        classes: [
            { id: 'group1-rigid', label: 'Group 1 (large), rigid support', boundaries: [2.3, 4.5, 7.1] },
            { id: 'group1-flexible', label: 'Group 1 (large), flexible support', boundaries: [3.5, 7.1, 11.0] },
            { id: 'group2-rigid', label: 'Group 2 (medium), rigid support', boundaries: [1.4, 2.8, 4.5] },
            { id: 'group2-flexible', label: 'Group 2 (medium), flexible support', boundaries: [2.3, 4.5, 7.1] }
        ]
    },
    {
        id: 'iso10816-1-1995',
        label: 'ISO 10816-1:1995 (general classes)',
        status: 'withdrawn',
        supersededBy: 'ISO 20816-1',
        note: 'Withdrawn. Class I–IV values as widely reproduced in instrument manuals.',
        measurement: 'Broadband velocity RMS on non-rotating parts (typically 10–1000 Hz)',
        unit: 'mm/s',
        classes: [
            { id: 'class1', label: 'Class I (small machines)', boundaries: [0.71, 1.8, 4.5] },
            { id: 'class2', label: 'Class II (medium machines)', boundaries: [1.12, 2.8, 7.1] },
            { id: 'class3', label: 'Class III (large, rigid foundation)', boundaries: [1.8, 4.5, 11.2] },
            { id: 'class4', label: 'Class IV (large, soft foundation)', boundaries: [2.8, 7.1, 18.0] }
        ]
    }
];

const ZONES = ['A', 'B', 'C', 'D'];

function getPreset(id) {
    return PRESETS.find(p => p.id === id) || null;
}

function getClass(presetId, classId) {
    const preset = getPreset(presetId);
    if (!preset) { return null; }
    return preset.classes.find(c => c.id === classId) || null;
}

/**
 * Validate a boundary triple [A/B, B/C, C/D].
 * Returns null when valid, or an error message.
 */
function validateBoundaries(b) {
    if (!Array.isArray(b) || b.length !== 3) {
        return 'boundaries must be an array of three numbers [A/B, B/C, C/D]';
    }
    for (const v of b) {
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
            return 'boundaries must be finite, non-negative numbers';
        }
    }
    if (!(b[0] < b[1] && b[1] < b[2])) {
        return 'boundaries must be strictly increasing (A/B < B/C < C/D)';
    }
    return null;
}

/**
 * Classify a value into zone A–D. A value equal to a boundary falls into
 * the higher zone (the boundary is the lower edge of the next zone).
 */
function classify(value, boundaries) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TypeError('value must be a finite number');
    }
    const err = validateBoundaries(boundaries);
    if (err) { throw new RangeError(err); }
    let i = 0;
    while (i < 3 && value >= boundaries[i]) { i++; }
    return ZONES[i];
}

/**
 * Validate a hysteresis margin (a fraction of the boundary, 0.05 = 5 %).
 * Returns null when valid, or an error message.
 */
function validateHysteresis(margin) {
    if (typeof margin !== 'number' || !Number.isFinite(margin) || margin < 0 || margin >= 1) {
        return 'margin must be a finite number from 0 up to (not including) 1';
    }
    return null;
}

/**
 * Classify like `classify`, but leave `previousZone` toward a better zone only once the value is below that
 * zone's lower boundary times (1 - margin); a worse zone is entered at once. Several zones can be left in one
 * step. With margin 0, or a previousZone that is not one of ZONES, the result equals `classify`.
 */
function classifyWithHysteresis(value, boundaries, previousZone, margin) {
    const zone = classify(value, boundaries);
    const err = validateHysteresis(margin);
    if (err) { throw new RangeError(err); }
    const floor = ZONES.indexOf(zone);
    let i = ZONES.indexOf(previousZone);
    while (i > floor && value < boundaries[i - 1] * (1 - margin)) { i--; }
    return i > floor ? ZONES[i] : zone;
}

/** Default baseline ratios [A/B, B/C, C/D]: starting points, not taken from a standard. */
const DEFAULT_BASELINE_RATIOS = [1.25, 1.5, 2.0];

/**
 * Validate a baseline value and ratio triple [A/B, B/C, C/D].
 * Returns null when valid, or an error message.
 */
function validateBaseline(baseline, ratios) {
    if (typeof baseline !== 'number' || !Number.isFinite(baseline) || baseline <= 0) {
        return 'baseline must be a positive number';
    }
    if (!Array.isArray(ratios) || ratios.length !== 3) {
        return 'ratios must be an array of three numbers [A/B, B/C, C/D]';
    }
    for (const r of ratios) {
        if (typeof r !== 'number' || !Number.isFinite(r) || r <= 0) {
            return 'ratios must be finite, positive numbers';
        }
    }
    if (!(ratios[0] < ratios[1] && ratios[1] < ratios[2])) {
        return 'ratios must be strictly increasing (A/B < B/C < C/D)';
    }
    return null;
}

/**
 * Convert a baseline and ratios into a boundary triple for `classify`,
 * e.g. baseline 2 mm/s with ratios [1.25, 1.5, 2] gives [2.5, 3, 4].
 */
function baselineBoundaries(baseline, ratios = DEFAULT_BASELINE_RATIOS) {
    const err = validateBaseline(baseline, ratios);
    if (err) { throw new RangeError(err); }
    return ratios.map(r => baseline * r);
}

module.exports = {
    STATUS_AS_OF, PRESETS, ZONES, DEFAULT_BASELINE_RATIOS,
    getPreset, getClass, validateBoundaries, classify, validateHysteresis, classifyWithHysteresis,
    validateBaseline, baselineBoundaries
};
