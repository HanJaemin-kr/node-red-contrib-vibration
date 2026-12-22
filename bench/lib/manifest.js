'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { FAULTS } = require('../../lib/diagnose');

const LABELS = ['none', ...Object.values(FAULTS), 'unbalance', 'misalignment'];

function check(record, where) {
    const fail = msg => { throw new RangeError(where + ': ' + msg); };
    if (typeof record.file !== 'string' || record.file === '') { fail('"file" is required'); }
    if (!(record.sampleRate > 0)) { fail('"sampleRate" (Hz) is required'); }
    if (!(record.rpm > 0) && !(record.nominalRpm > 0)) { fail('"rpm" (measured) or "nominalRpm" (nameplate) is required'); }
    if (record.fault != null && !LABELS.includes(record.fault)) {
        fail('"fault" must be one of ' + LABELS.join(', ') + ', or left out when unknown');
    }
    if (record.url != null && !/^https:\/\//.test(record.url)) { fail('"url" must start with https://'); }
    return record;
}

/** Load a dataset description; `defaults` fill in whatever a record leaves out. */
function loadManifest(file) {
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(m.records) || m.records.length === 0) { throw new RangeError(file + ': "records" must be a non-empty array'); }
    const records = m.records.map((r, i) => check({ ...m.defaults, ...r }, file + ' record ' + (i + 1)));
    return { ...m, name: m.name || path.basename(file, '.json'), records };
}

const PARALLEL = 4; // enough to be quick, few enough to be polite to a university server
const ATTEMPTS = 3;
const TIMEOUT_MS = 10 * 60 * 1000; // some archives need minutes for a 50 MB file

async function fetchBuffer(url, retryMs) {
    for (let attempt = 1; ; attempt++) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
            if (!res.url.startsWith('https://')) { throw new Error('redirected to ' + res.url + ', which is not https'); }
            if (!res.ok) { throw new Error('HTTP ' + res.status); }
            return Buffer.from(await res.arrayBuffer());
        } catch (err) {
            if (attempt === ATTEMPTS) { throw new Error(url + ': ' + err.message, { cause: err }); }
            await new Promise(resolve => setTimeout(resolve, retryMs * attempt));
        }
    }
}

/** Write through a new temporary file, so an interrupted run leaves no partial recording. */
function save(root, target, body) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.realpathSync(path.dirname(target)) !== path.join(fs.realpathSync(root), path.relative(root, path.dirname(target)))) {
        throw new RangeError(target + ' is reached through a symbolic link');
    }
    const temp = path.join(path.dirname(target), '.' + randomUUID() + '.part');
    fs.writeFileSync(temp, body, { flag: 'wx' });
    fs.renameSync(temp, target);
}

/** Fetch records that have a url and are not in dir yet. Files keep the name given in the manifest. */
async function download(records, dir, log = () => {}, retryMs = 1000) {
    const root = path.resolve(dir);
    const queue = new Map();
    for (const r of records) {
        const target = path.resolve(root, r.file);
        if (!r.url || fs.existsSync(target)) { continue; }
        // A shared manifest must not be able to write outside the data directory.
        if (!target.startsWith(root + path.sep)) { throw new RangeError('"' + r.file + '" is outside the data directory'); }
        queue.set(target, r.url);
    }
    const pending = [...queue];
    const worker = async () => {
        while (pending.length) {
            const [target, url] = pending.shift();
            log('downloading ' + url);
            const body = await fetchBuffer(url, retryMs);
            save(root, target, body);
        }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
}

module.exports = { LABELS, check, loadManifest, download };
