'use strict';

const { analyze } = require('../../lib/diagnose');

/**
 * Run diagnose on consecutive segments, as a flow would receive them.
 * A record shorter than one segment is analysed whole; a shorter tail is dropped.
 *
 * @returns {{segments:number, counts:Object<string,number>, alarms:number, warnings:string[]}}
 *   counts: segments with each finding; alarms: segments with any finding
 */
function scoreRecord(samples, record, opts = {}) {
    const size = Math.min(samples.length, Math.round((opts.seconds || 1) * record.sampleRate));
    const counts = {};
    const warnings = new Set();
    let segments = 0, alarms = 0;
    for (let start = 0; start + size <= samples.length; start += size) {
        const result = analyze(samples.slice(start, start + size), record.sampleRate, {
            unit: record.unit,
            rpm: record.rpm,
            nominalRpm: record.nominalRpm,
            bearing: record.bearing,
            band: opts.band || record.band,
            threshold: opts.threshold,
            averageShort: opts.averageShort
        });
        segments++;
        if (result.findings.length) { alarms++; }
        for (const f of result.findings) { counts[f.fault] = (counts[f.fault] || 0) + 1; }
        for (const w of result.warnings || []) { warnings.add(w); }
    }
    return { segments, counts, alarms, warnings: [...warnings] };
}

/** Findings present in more than half of the segments. */
function reported(score) {
    return Object.keys(score.counts).filter(f => score.counts[f] > score.segments / 2);
}

/** Totals per true condition; records without a label are left out. */
function summarize(results) {
    const groups = new Map();
    for (const { record, score } of results) {
        if (record.fault == null) { continue; }
        const g = groups.get(record.fault) || { fault: record.fault, records: 0, detected: 0, other: 0, segments: 0, segmentsDetected: 0 };
        const found = reported(score);
        g.records++;
        g.segments += score.segments;
        if (record.fault !== 'none') {
            if (found.includes(record.fault)) { g.detected++; }
            g.segmentsDetected += score.counts[record.fault] || 0;
        } else {
            g.segmentsDetected += score.alarms;
        }
        if (found.some(f => f !== record.fault)) { g.other++; }
        groups.set(record.fault, g);
    }
    return [...groups.values()];
}

const share = (n, total) => n + '/' + total + ' (' + Math.round(100 * n / total) + '%)';

function markdown(results) {
    const lines = [];
    const groups = summarize(results);
    const faults = groups.filter(g => g.fault !== 'none');
    const healthy = groups.find(g => g.fault === 'none');
    if (faults.length) {
        lines.push('| True fault | Recordings detected | Segments detected | Recordings with another finding |', '|---|---|---|---|');
        for (const g of faults) {
            lines.push('| ' + [g.fault, share(g.detected, g.records), share(g.segmentsDetected, g.segments), share(g.other, g.records)].join(' | ') + ' |');
        }
        lines.push('');
    }
    if (healthy) {
        lines.push('Healthy recordings with a false alarm: ' + share(healthy.other, healthy.records) +
            '; healthy segments with any finding: ' + share(healthy.segmentsDetected, healthy.segments) + '.', '');
    }
    lines.push('| Recording | True condition | Segments | Findings (segments) |', '|---|---|---|---|');
    for (const { record, score } of results) {
        const found = Object.entries(score.counts).sort((a, b) => b[1] - a[1]).map(([f, n]) => f + ' ' + n).join(', ');
        lines.push('| ' + [record.name || record.file, record.fault || 'unknown', score.segments, found || '-'].join(' | ') + ' |');
    }
    return lines.join('\n') + '\n';
}

module.exports = { scoreRecord, reported, summarize, markdown };
