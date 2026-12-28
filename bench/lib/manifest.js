'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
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
    if (record.sha256 != null && !/^[0-9a-f]{64}$/.test(record.sha256)) { fail('"sha256" must be 64 lowercase hex digits'); }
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
const REDIRECTS = 10;
const TIMEOUT_MS = 10 * 60 * 1000; // some archives need minutes for a 50 MB file
const USER_AGENT = 'node-red-contrib-vibration'; // Zenodo answers 403 to fetch's own, "node"

async function fetchBuffer(url, retryMs) {
    for (let attempt = 1; ; attempt++) {
        try {
            const signal = AbortSignal.timeout(TIMEOUT_MS);
            let current = url;
            for (let hops = 0; ; hops++) {
                if (new URL(current).protocol !== 'https:') { throw new Error('redirected to ' + current + ', which is not https'); }
                const res = await fetch(current, { signal, redirect: 'manual', headers: { 'user-agent': USER_AGENT } });
                if ([301, 302, 303, 307, 308].includes(res.status)) {
                    const location = res.headers.get('location');
                    await res.body?.cancel();
                    if (!location || hops === REDIRECTS) { throw new Error('invalid or too many redirects'); }
                    current = new URL(location, current).href;
                    continue;
                }
                if (!res.url.startsWith('https://')) { throw new Error('redirected to ' + res.url + ', which is not https'); }
                if (!res.ok) {
                    await res.body?.cancel();
                    throw new Error('HTTP ' + res.status);
                }
                return Buffer.from(await res.arrayBuffer());
            }
        } catch (err) {
            if (attempt === ATTEMPTS) { throw new Error(url + ': ' + err.message, { cause: err }); }
            await new Promise(resolve => setTimeout(resolve, retryMs * attempt));
        }
    }
}

/** Resolve a manifest recording without following links inside the data directory. */
function recordingPath(dir, file) {
    const root = path.resolve(dir);
    const target = path.resolve(root, file);
    const relative = path.relative(root, target);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw new RangeError('"' + file + '" is outside the data directory');
    }
    let current = root;
    for (const part of relative.split(path.sep)) {
        if (process.platform === 'win32' && (/[:<>|"?*]/.test(part) || /[. ]$/.test(part))) {
            throw new RangeError(file + ' contains an invalid Windows path component');
        }
        current = path.join(current, part);
        if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
            throw new RangeError(target + ' is reached through a symbolic link');
        }
    }
    return target;
}

/** Where a recording is. Only a record with a url, which a shared manifest can make us write, is confined to dir. */
function locate(dir, record) {
    return record.url ? recordingPath(dir, record.file) : path.resolve(dir, record.file);
}

/** Throw when the recording is not the one the manifest describes. Without a sha256 there is nothing to compare. */
function verify(record, body) {
    if (record.sha256 && createHash('sha256').update(body).digest('hex') !== record.sha256) {
        throw new RangeError(record.file + ': sha256 differs from the dataset; it is another recording, damaged, or changed at the source');
    }
}

/** Write through a new temporary file, so an interrupted run leaves no partial recording. */
function save(root, record, body) {
    verify(record, body);
    const target = locate(root, record);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temp = path.join(path.dirname(target), '.' + randomUUID() + '.part');
    try {
        fs.writeFileSync(temp, body, { flag: 'wx' });
        fs.renameSync(temp, target);
    } finally {
        fs.rmSync(temp, { force: true });
    }
}

/** Fetch records that have a url and are not in dir yet. Files keep the name given in the manifest. */
async function download(records, dir, log = () => {}, retryMs = 1000) {
    const root = path.resolve(dir);
    const queue = new Map();
    for (const r of records) {
        const target = locate(root, r);
        if (!r.url || fs.existsSync(target)) { continue; }
        const key = process.platform === 'win32' ? target.toLowerCase() : target;
        const previous = queue.get(key);
        if (previous && previous.url !== r.url) {
            throw new RangeError(r.file + ': conflicting download sources');
        }
        if (previous?.sha256 && r.sha256 && previous.sha256 !== r.sha256) {
            throw new RangeError(r.file + ': conflicting download checksums');
        }
        // A duplicate without a checksum must not weaken a checked download.
        if (!previous?.sha256) { queue.set(key, r); }
    }
    const pending = [...queue.values()];
    const worker = async () => {
        while (pending.length) {
            const record = pending.shift();
            log('downloading ' + record.url);
            const body = await fetchBuffer(record.url, retryMs);
            save(root, record, body);
        }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
}

module.exports = { LABELS, check, loadManifest, download, locate, verify };
