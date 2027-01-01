#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { readSignal } = require('./lib/read');
const { check, loadManifest, download, locate, verify } = require('./lib/manifest');
const { scoreRecord, markdown } = require('./lib/score');

const USAGE = `Run vibration-diagnose on recordings.

  node bench/run.js <dataset.json> [--download] [options]
  node bench/run.js <recording.csv|.mat> --rate <Hz> --rpm <rpm> [options]

One recording:
  --rate <Hz>          sampling rate
  --rpm <rpm>          measured speed, or --nominal <rpm> to estimate it near the nameplate speed
  --bearing <b,d,D[,angle]>  balls, ball diameter, pitch diameter (same unit), contact angle in degrees
  --unit <unit>        g (default), m/s2, mm/s, in/s, um, mil
  --column <name|n>    CSV column (name first, then number) or .mat variable
  --column-index <n>   explicit one-based text column number, instead of --column

Dataset:
  --download           fetch missing files listed with a url
  --data <dir>         where the files are (default: bench/data/<name> if the dataset has urls, else next to the json)

Both:
  --band <lo,hi|auto>  envelope band in Hz (default 500,2000), or the most impulsive one per segment
  --threshold <x>      background ratio threshold (default 3)
  --average-short      average segments of 30 to 45 shaft revolutions too
  --seconds <s>        segment length (default 1)
  --out <file.md>      also write the report to a file
`;

const OPTIONS = {
    download: { type: 'boolean' }, 'average-short': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    ...Object.fromEntries(['rate', 'rpm', 'nominal', 'bearing', 'unit', 'column', 'column-index', 'data', 'band', 'threshold', 'seconds', 'out']
        .map(name => [name, { type: 'string' }]))
};

function positive(value, name) {
    if (value === undefined) { return undefined; }
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) { throw new RangeError('--' + name + ' must be a positive number'); }
    return n;
}

function list(value, name, min, max) {
    if (value === undefined) { return undefined; }
    const v = value.split(',').map(s => (s.trim() === '' ? NaN : Number(s)));
    if (v.length < min || v.length > max || !v.every(Number.isFinite)) { throw new RangeError('--' + name + ': see --help for the format'); }
    return v;
}

function singleRecord(file, o) {
    const b = list(o.bearing, 'bearing', 3, 4);
    return check({
        file: path.resolve(file),
        name: path.basename(file),
        sampleRate: positive(o.rate, 'rate'),
        rpm: positive(o.rpm, 'rpm'),
        nominalRpm: positive(o.nominal, 'nominal'),
        unit: o.unit,
        column: o.column,
        columnIndex: o['column-index'],
        bearing: b && { balls: b[0], ballDiameter: b[1], pitchDiameter: b[2], contactAngle: b[3] }
    }, file);
}

async function main(argv) {
    const { values: o, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
    if (o.help || positionals.length !== 1) {
        process.stdout.write(USAGE);
        if (!o.help) { process.exitCode = 2; }
        return;
    }
    const input = positionals[0];
    const opts = { band: o.band === 'auto' ? 'auto' : list(o.band, 'band', 2, 2), threshold: positive(o.threshold, 'threshold'), seconds: positive(o.seconds, 'seconds') || 1, averageShort: o['average-short'] };

    let records, title, dir = '.';
    if (path.extname(input) === '.json') {
        if (o['column-index'] !== undefined) { throw new RangeError('set columnIndex in the dataset instead of --column-index'); }
        const m = loadManifest(input);
        const remote = m.records.some(r => r.url);
        dir = o.data || (remote ? path.join(__dirname, 'data', path.basename(input, '.json')) : path.dirname(input));
        if (o.download) { await download(m.records, dir, msg => process.stderr.write(msg + '\n')); }
        records = m.records;
        title = m.name;
    } else {
        records = [singleRecord(input, o)];
        title = path.basename(input);
    }

    const results = [];
    const notes = new Set();
    for (const record of records) {
        const file = locate(dir, record);
        if (!fs.existsSync(file)) {
            throw new Error(file + ' not found' + (record.url ? '; add --download to fetch it' : ''));
        }
        try {
            if (record.sha256) { verify(record, fs.readFileSync(file)); }
            const score = scoreRecord(readSignal(file, record.column, record.columnIndex), record, opts);
            results.push({ record, score });
            score.warnings.forEach(w => notes.add(w));
        } catch (err) {
            throw new Error((record.name || record.file) + ': ' + err.message, { cause: err });
        }
    }

    const settings = 'band ' + (Array.isArray(opts.band) ? opts.band.join('-') + ' Hz' : opts.band || 'default') + ', threshold ' + (opts.threshold || 'default') +
        ', ' + opts.seconds + ' s segments' + (opts.averageShort ? ', short records averaged' : '');
    const report = '# ' + title + '\n\nSettings: ' + settings + '. A finding counts for a recording when it appears in more than half of its segments.\n\n' +
        markdown(results) + (notes.size ? '\nWarnings: ' + [...notes].join('; ') + '\n' : '');
    process.stdout.write(report);
    if (o.out) { fs.writeFileSync(o.out, report); }
}

main(process.argv.slice(2)).catch(err => {
    process.stderr.write('error: ' + err.message + '\n');
    process.exitCode = 1;
});
