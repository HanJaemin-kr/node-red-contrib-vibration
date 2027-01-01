'use strict';

const should = require('should');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { readMat } = require('../../bench/lib/mat');
const { fromMat, fromText, readSignal } = require('../../bench/lib/read');
const { loadManifest, download, locate, verify } = require('../../bench/lib/manifest');
const { scoreRecord, reported, summarize } = require('../../bench/lib/score');
const { noise, add, impacts } = require('../signals');

const RUN = path.join(__dirname, '../../bench/run.js');
const BEARING = { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04 };
const FS = 12000;

function el(type, data) {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(type, 0);
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, Buffer.alloc((8 - data.length % 8) % 8)]);
}

const sha256 = text => createHash('sha256').update(text).digest('hex');

function int32(...v) { return Buffer.from(Int32Array.from(v).buffer); }

function matrix(name, values, dims = [values.length, 1], cls = 6, imaginary) {
    return el(14, Buffer.concat([
        el(6, int32(cls | (imaginary ? 0x0800 : 0), 0)), el(5, int32(...dims)), el(1, Buffer.from(name)),
        el(9, Buffer.from(Float64Array.from(values).buffer)),
        ...(imaginary ? [el(9, Buffer.from(Float64Array.from(imaginary).buffer))] : [])
    ]));
}

function struct(name, fields, dims = [1, 1]) {
    const names = Buffer.alloc(32 * Object.keys(fields).length);
    Object.keys(fields).forEach((f, i) => names.write(f, 32 * i));
    return el(14, Buffer.concat([
        el(6, int32(2, 0)), el(5, int32(...dims)), el(1, Buffer.from(name)), el(5, int32(32)), el(1, names),
        ...Object.values(fields)
    ]));
}

function mat(...elements) {
    const head = Buffer.alloc(128, ' ');
    head.write('MATLAB 5.0 MAT-file');
    head.writeUInt16LE(0x0100, 124);
    head.write('IM', 126);
    return Buffer.concat([head, ...elements]);
}

function outerRace(seconds) {
    const n = FS * seconds;
    return add(noise(n, 0.05), impacts(n, FS, { faultHz: 3.585 * 25, resonanceHz: 1200 }));
}

describe('bench', function () {
    let tmp;
    before(function () { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-')); });
    after(function () { fs.rmSync(tmp, { recursive: true, force: true }); });

    describe('readMat', function () {
        it('reads plain and compressed variables', function () {
            const packed = zlib.deflateSync(matrix('b', [4, 5]));
            const head = Buffer.alloc(8);
            head.writeUInt32LE(15, 0);
            head.writeUInt32LE(packed.length, 4);
            const vars = readMat(mat(matrix('a', [1.5, -2, 3]), Buffer.concat([head, packed]), matrix('c', [6])));
            vars.get('a').values.should.eql([1.5, -2, 3]);
            vars.get('b').values.should.eql([4, 5]);
            vars.get('c').values.should.eql([6]);
        });

        it('skips variables that are not numeric', function () {
            [...readMat(mat(matrix('s', [1], [1, 1], 4), matrix('a', [1, 2]))).keys()].should.eql(['a']);
        });

        it('reads the fields of a struct', function () {
            const inner = struct('', { gs: matrix('', [7, 8]) });
            const vars = readMat(mat(struct('bearing', { sr: matrix('', [48828]), empty: el(14, Buffer.alloc(0)), gs: matrix('', [1, 2, 3]), more: inner })));
            [...vars.keys()].should.eql(['bearing.sr', 'bearing.gs', 'bearing.more.gs']);
            vars.get('bearing.gs').values.should.eql([1, 2, 3]);
            // An array of structs has no single value per field.
            readMat(mat(struct('s', { a: matrix('', [1, 2]) }, [1, 2]))).size.should.equal(0);
        });

        it('rejects other, v7.3 and truncated files', function () {
            (() => readMat(Buffer.from('a,b\n1,2'))).should.throw(/not a MATLAB/);
            const v73 = mat();
            v73.write('MATLAB 7.3 MAT-file');
            (() => readMat(v73)).should.throw(/7\.3/);
            (() => readMat(mat(matrix('a', [1, 2, 3])).subarray(0, 180))).should.throw(/truncated/);
        });
    });

    describe('column choice', function () {
        const two = mat(matrix('X1_DE_time', [1, 2]), matrix('X1_FE_time', [3, 4]), matrix('X1RPM', [1797]));

        it('takes a .mat variable by name or pattern and lists the choices when unclear', function () {
            fromMat(two, '*_FE_time').should.eql([3, 4]);
            (() => fromMat(two)).should.throw(/more than one.*X1_DE_time, X1_FE_time/);
            (() => fromMat(two, 'z')).should.throw(/no variable fits "z"/);
            (() => fromMat(mat(matrix('m', [1, 2, 3, 4], [2, 2])), 'm')).should.throw(/2x2 matrix/);
        });

        it('checks the shape and values of the chosen .mat variable', function () {
            (() => fromMat(mat(matrix('m', [1, 2, 3, 4], [2, 2])))).should.throw(/2x2 matrix/);
            fromMat(mat(matrix('m', [1, 2], [1, 2]))).should.eql([1, 2]);
            (() => fromMat(mat(matrix('m', [1, NaN])))).should.throw(/sample 2/);
        });

        it('rejects a complex waveform but allows selecting a real variable', function () {
            const data = mat(matrix('complex', [1, 2], [2, 1], 6, [3, 4]), matrix('real', [5, 6]));
            (() => fromMat(data, 'complex')).should.throw(/complex/);
            fromMat(data, 'real').should.eql([5, 6]);
        });

        it('reads text with and without a header', function () {
            fromText('1\n2\n\n3\n').should.eql([1, 2, 3]);
            fromText('unit: g\ntime,"x"\n0,1.5\n1,2e-1\n', 'x').should.eql([1.5, 0.2]);
            fromText('time;x\r\n0;7\r\n', '2').should.eql([7]);
            fromText('0 1\n1 2\n', 2).should.eql([1, 2]);
        });

        it('rejects a duplicate CSV column name and accepts a one-based column number', function () {
            const csv = 'time,x,x\n0,1,9\n1,2,8\n';
            (() => fromText(csv, 'x')).should.throw(/more than one column fits "x".*column number.*1/);
            (() => fromText(csv, '*')).should.throw(/more than one column fits/);
            fromText(csv, 'time').should.eql([0, 1]);
            fromText(csv, '2').should.eql([1, 2]);
            fromText(csv, '3').should.eql([9, 8]);
            fromText(csv, 2).should.eql([1, 2]);
            fromText(csv, 3).should.eql([9, 8]);
        });

        it('keeps numbered selection available for duplicate numeric CSV headers', function () {
            const csv = 'time,2,2\n0,1,9\n1,2,8\n';
            fromText(csv, '2').should.eql([1, 2]);
            fromText(csv, 2).should.eql([1, 2]);
            fromText(csv, '3').should.eql([9, 8]);
            fromText(csv, 3).should.eql([9, 8]);
            const unique = 'time,x,2\n0,1,9\n1,2,8\n';
            fromText(unique, '2').should.eql([9, 8]);
            fromText(unique, 2).should.eql([9, 8]);
            (() => fromText('time,9,9\n0,1,9\n', '9')).should.throw(/more than one column fits "9"/);
        });

        it('selects a physical column even when a different column has its numeric name', function () {
            const csv = 'time,x,x,2\n0,1,9,77\n1,2,8,66\n';
            fromText(csv, '2').should.eql([77, 66]);
            fromText(csv, undefined, 2).should.eql([1, 2]);
            fromText(csv, undefined, '3').should.eql([9, 8]);
            for (const invalid of [0, -1, '1.5', '5', 'x', [2], true]) {
                (() => fromText(csv, undefined, invalid)).should.throw(/column index.*1.*4/);
            }
            (() => fromText(csv, 'x', 2)).should.throw(/one of.*column.*columnIndex/);
            const f = path.join(tmp, 'one.mat');
            fs.writeFileSync(f, two);
            (() => readSignal(f, undefined, 2)).should.throw(/column index.*text files/);
        });

        it('explains unclear columns and bad cells', function () {
            (() => fromText('t,x\n0,1\n')).should.throw(/more than one.*t, x/);
            (() => fromText('t,x\n0,1\n1,\n', 'x')).should.throw(/line 3/);
            (() => fromText('hello')).should.throw(/no numeric rows/);
        });
    });

    describe('manifest', function () {
        function write(content) {
            const f = path.join(tmp, 'm.json');
            fs.writeFileSync(f, JSON.stringify(content));
            return f;
        }
        const ok = { file: 'a.csv', sampleRate: 1000, rpm: 1500 };

        it('applies defaults and names the faulty record', function () {
            loadManifest(write({ defaults: { sampleRate: 1000, rpm: 1500 }, records: [{ file: 'a.csv', rpm: 900 }] }))
                .records[0].should.eql({ file: 'a.csv', sampleRate: 1000, rpm: 900 });
            (() => loadManifest(write({ records: [ok, { ...ok, fault: 'outer' }] }))).should.throw(/record 2.*outer-race/);
            (() => loadManifest(write({ records: [{ ...ok, rpm: undefined }] }))).should.throw(/rpm/);
            (() => loadManifest(write({ records: [{ ...ok, url: 'http://x/a' }] }))).should.throw(/https/);
            (() => loadManifest(write({ records: [{ ...ok, sha256: 'abc' }] }))).should.throw(/sha256/);
        });

        it('does not download outside the data directory', async function () {
            await download([{ ...ok, file: '../a.csv', url: 'https://example.invalid/a' }], tmp).should.be.rejectedWith(/outside/);
        });

        describe('with a stubbed network', function () {
            const realFetch = global.fetch;
            const rec = file => ({ ...ok, file, url: 'https://example.invalid/' + file });
            const reply = (body, extra) => ({ ok: true, status: 200, url: 'https://example.invalid/', arrayBuffer: async () => Buffer.from(body), ...extra });
            let dir;
            beforeEach(function () { dir = fs.mkdtempSync(path.join(tmp, 'dl-')); });
            afterEach(function () { global.fetch = realFetch; });

            it('saves files, retries, and keeps a recording named like a partial file', async function () {
                let calls = 0;
                global.fetch = async url => (++calls === 1 ? reply('', { ok: false, status: 503 }) : reply(url.split('/').pop()));
                await download([rec('a.csv.part'), rec('a.csv')], dir, undefined, 1);
                calls.should.equal(3);
                fs.readdirSync(dir).sort().should.eql(['a.csv', 'a.csv.part']);
                fs.readFileSync(path.join(dir, 'a.csv'), 'utf8').should.equal('a.csv');
            });

            it('gives up with the url, and refuses a redirect to http', async function () {
                global.fetch = async () => reply('', { ok: false, status: 404 });
                await download([rec('a.csv')], dir, undefined, 1).should.be.rejectedWith(/invalid\/a\.csv: HTTP 404/);
                global.fetch = async () => reply('x', { url: 'http://example.invalid/' });
                await download([rec('a.csv')], dir, undefined, 1).should.be.rejectedWith(/not https/);
                fs.readdirSync(dir).should.eql([]);
            });

            it('checks every redirect before fetching it', async function () {
                const calls = [];
                global.fetch = async (url, options) => {
                    calls.push(url);
                    options.redirect.should.equal('manual');
                    return reply('', { ok: false, status: 302, headers: new Headers({ location: 'http://example.invalid/a' }) });
                };
                await download([rec('a.csv')], dir, undefined, 1).should.be.rejectedWith(/not https/);
                calls.should.eql(Array(3).fill(rec('a.csv').url));
            });

            it('follows relative HTTPS redirects, names itself at each and downloads a recording once', async function () {
                const calls = [];
                const agents = [];
                global.fetch = async (url, options) => {
                    calls.push(url);
                    agents.push(new Headers(options.headers).get('user-agent'));
                    return calls.length === 1
                        ? reply('', { ok: false, status: 302, headers: new Headers({ location: '/recording' }) })
                        : reply('waveform');
                };
                const record = rec('a.csv');
                await download([record], dir, undefined, 1);
                await download([record], dir, undefined, 1);
                calls.should.eql([record.url, 'https://example.invalid/recording']);
                agents.should.eql(['node-red-contrib-vibration', 'node-red-contrib-vibration']);
                fs.readFileSync(locate(dir, record), 'utf8').should.equal('waveform');
            });

            it('does not save a download with another checksum', async function () {
                global.fetch = async () => reply('error page');
                const record = { ...rec('a.csv'), sha256: sha256('waveform') };
                await download([record], dir, undefined, 1).should.be.rejectedWith(/a\.csv: sha256 differs/);
                fs.readdirSync(dir).should.eql([]);
                global.fetch = async () => reply('waveform');
                await download([record], dir, undefined, 1);
                fs.readdirSync(dir).should.eql(['a.csv']);
            });

            it('rejects conflicting URLs for the same recording', async function () {
                global.fetch = async url => reply(url);
                await download([rec('a.csv'), { ...rec('a.csv'), url: 'https://example.invalid/other' }], dir, undefined, 1)
                    .should.be.rejectedWith(/source/);
            });

            it('rejects conflicting checksums before downloading the same recording', async function () {
                let calls = 0;
                global.fetch = async () => { calls++; return reply('waveform'); };
                const record = rec('a.csv');
                await download([{ ...record, sha256: sha256('other') }, { ...record, sha256: sha256('waveform') }], dir, undefined, 1)
                    .should.be.rejectedWith(/conflicting download checksums/);
                calls.should.equal(0);
                fs.readdirSync(dir).should.eql([]);
            });

            it('keeps a checksum when another record has none, in either order', async function () {
                global.fetch = async () => reply('other');
                const record = rec('a.csv');
                const checked = { ...record, sha256: sha256('waveform') };
                for (const records of [[checked, record], [record, checked]]) {
                    await download(records, dir, undefined, 1).should.be.rejectedWith(/sha256 differs/);
                    fs.readdirSync(dir).should.eql([]);
                }
            });

            it('downloads identical checksums only once', async function () {
                let calls = 0;
                global.fetch = async () => { calls++; return reply('waveform'); };
                const record = { ...rec('a.csv'), sha256: sha256('waveform') };
                await download([record, { ...record }], dir, undefined, 1);
                calls.should.equal(1);
                fs.readFileSync(path.join(dir, record.file), 'utf8').should.equal('waveform');
            });

            it('rechecks the recording path after a download', async function () {
                const outside = fs.mkdtempSync(path.join(tmp, 'out-'));
                global.fetch = async () => {
                    fs.symlinkSync(outside, path.join(dir, 'sub'), 'junction');
                    return reply('x');
                };
                await download([rec('sub/a.csv')], dir, undefined, 1).should.be.rejectedWith(/symbolic link/);
                fs.readdirSync(outside).should.eql([]);
            });

            it('saves under the resolved filename', async function () {
                global.fetch = async () => reply('x');
                const record = { ...rec('a.csv'), file: 'a.csv/.' };
                await download([record], dir, undefined, 1);
                fs.readFileSync(path.join(dir, 'a.csv'), 'utf8').should.equal('x');
            });

            it('does not write through a symbolic link', async function () {
                const outside = fs.mkdtempSync(path.join(tmp, 'out-'));
                fs.symlinkSync(outside, path.join(dir, 'sub'), 'junction');
                global.fetch = async () => reply('x');
                await download([rec('sub/a.csv')], dir, undefined, 1).should.be.rejectedWith(/symbolic link/);
                fs.readdirSync(outside).should.eql([]);
                await download([rec('sub/nested/a.csv')], dir, undefined, 1).should.be.rejectedWith(/symbolic link/);
                fs.readdirSync(outside).should.eql([]);
                fs.writeFileSync(path.join(outside, 'existing.csv'), '1');
                (() => locate(dir, rec('sub/existing.csv'))).should.throw(/symbolic link/);
                await download([rec('sub/existing.csv')], dir, undefined, 1).should.be.rejectedWith(/symbolic link/);
            });
        });

        it('takes local recordings from anywhere, downloads only from the data directory', function () {
            const url = 'https://example.invalid/a';
            const elsewhere = path.join(tmp, 'elsewhere.csv');
            const dir = fs.mkdtempSync(path.join(tmp, 'own-'));
            locate(dir, { ...ok, file: '../elsewhere.csv' }).should.equal(elsewhere);
            locate(dir, { ...ok, file: elsewhere }).should.equal(elsewhere);
            (() => locate(dir, { ...ok, file: '../elsewhere.csv', url })).should.throw(/outside/);
            (() => locate(dir, { ...ok, file: elsewhere, url })).should.throw(/outside/);
        });

        it('compares a recording with its checksum when there is one', function () {
            verify({ ...ok, sha256: sha256('x') }, Buffer.from('x'));
            verify(ok, Buffer.from('anything'));
            (() => verify({ ...ok, sha256: sha256('x') }, Buffer.from('y'))).should.throw(/sha256 differs/);
        });

        it('ships valid datasets with a checksum for every download', function () {
            const datasets = path.join(__dirname, '../../bench/datasets');
            for (const name of fs.readdirSync(datasets)) {
                loadManifest(path.join(datasets, name)).records.filter(r => r.url && !r.sha256).should.eql([], name);
            }
            loadManifest(path.join(datasets, 'cwru.json')).records.should.have.length(64);
        });
    });

    describe('scoring', function () {
        const record = { sampleRate: FS, rpm: 1500, bearing: BEARING, unit: 'g' };

        it('counts findings per whole segment', function () {
            const s = scoreRecord(outerRace(3.5), record);
            s.segments.should.equal(3);
            s.counts['outer-race'].should.equal(3);
            reported(s).should.containEql('outer-race');
        });

        it('analyses a record shorter than a segment whole', function () {
            scoreRecord(noise(FS / 2, 1), record).segments.should.equal(1);
        });

        it('summarises labelled records and needs more than half of the segments', function () {
            const r = (fault, counts, alarms) => ({ record: { fault }, score: { segments: 4, counts, alarms } });
            const s = summarize([
                r('ball', { ball: 2 }, 2), r('ball', { ball: 3, cage: 3 }, 3),
                r('none', { cage: 1 }, 1), r('none', { cage: 3 }, 3), r(undefined, { cage: 4 }, 4)
            ]);
            s.should.have.length(2);
            s[0].should.containEql({ fault: 'ball', records: 2, detected: 1, other: 1, segmentsDetected: 5, segments: 8 });
            s[1].should.containEql({ fault: 'none', records: 2, detected: 0, other: 1, segmentsDetected: 4 });
        });
    });

    describe('command line', function () {
        const run = (...args) => spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });

        it('diagnoses a single CSV', function () {
            const f = path.join(tmp, 'pump.csv');
            fs.writeFileSync(f, 'g\n' + outerRace(2).join('\n'));
            const r = run(f, '--rate', String(FS), '--rpm', '1500', '--bearing', '9,7.94,39.04');
            r.stderr.should.equal('');
            r.stdout.should.match(/\| pump\.csv \| unknown \| 2 \| outer-race 2/);
        });

        it('requires a column number when two CSV sensors have the same name', function () {
            const f = path.join(tmp, 'two-sensors.csv');
            const fault = outerRace(2);
            fs.writeFileSync(f, 'time,x,x\n' + fault.map((value, i) => [i / FS, value, 0].join(',')).join('\n'));
            const args = [f, '--rate', String(FS), '--rpm', '1500', '--bearing', '9,7.94,39.04'];
            const ambiguous = run(...args, '--column', 'x');
            ambiguous.status.should.equal(1);
            ambiguous.stderr.should.match(/more than one column fits "x".*column number.*1/);
            const faulty = run(...args, '--column', '2');
            faulty.status.should.equal(0);
            faulty.stderr.should.equal('');
            faulty.stdout.should.match(/\| two-sensors\.csv \| unknown \| 2 \| outer-race 2/);
            const quiet = run(...args, '--column', '3');
            quiet.status.should.equal(0);
            quiet.stderr.should.equal('');
            quiet.stdout.should.not.match(/outer-race/);
        });

        it('selects numbered CSV sensors even when their numeric header repeats', function () {
            const f = path.join(tmp, 'numeric-sensors.csv');
            const fault = outerRace(2);
            fs.writeFileSync(f, 'time,2,2\n' + fault.map((value, i) => [i / FS, value, 0].join(',')).join('\n'));
            const args = [f, '--rate', String(FS), '--rpm', '1500', '--bearing', '9,7.94,39.04'];
            const faulty = run(...args, '--column', '2');
            faulty.status.should.equal(0);
            faulty.stderr.should.equal('');
            faulty.stdout.should.match(/\| numeric-sensors\.csv \| unknown \| 2 \| outer-race 2/);
            const quiet = run(...args, '--column', '3');
            quiet.status.should.equal(0);
            quiet.stderr.should.equal('');
            quiet.stdout.should.not.match(/outer-race/);
        });

        it('offers an unambiguous column-index flag when a numeric header shadows the position', function () {
            const f = path.join(tmp, 'shadowed-sensors.csv');
            const fault = outerRace(2);
            fs.writeFileSync(f, 'time,x,x,2\n' + fault.map((value, i) => [i / FS, value, 0, 0].join(',')).join('\n'));
            const args = [f, '--rate', String(FS), '--rpm', '1500', '--bearing', '9,7.94,39.04'];
            const ambiguous = run(...args, '--column', 'x');
            ambiguous.status.should.equal(1);
            const explicit = run(...args, '--column-index', '2');
            explicit.status.should.equal(0);
            explicit.stdout.should.match(/\| shadowed-sensors\.csv \| unknown \| 2 \| outer-race 2/);
            explicit.stderr.should.equal('');
            ambiguous.stderr.should.match(/--column-index/);
            const named = run(...args, '--column', '2');
            named.status.should.equal(0);
            named.stdout.should.not.match(/outer-race/);
            run(...args, '--column-index', '5').status.should.equal(1);
            run(...args, '--column-index', '2', '--column', '2').status.should.equal(1);
            const manifest = path.join(tmp, 'shadowed.json');
            fs.writeFileSync(manifest, JSON.stringify({ records: [{
                file: path.basename(f), sampleRate: FS, rpm: 1500, bearing: BEARING, columnIndex: 2
            }] }));
            const dataset = run(manifest);
            dataset.status.should.equal(0);
            dataset.stdout.should.match(/\| shadowed-sensors\.csv \| unknown \| 2 \| outer-race 2/);
            run(manifest, '--column-index', '2').status.should.equal(1);
        });

        it('averages segments of 30 to 45 revolutions only with --average-short', function () {
            const f = path.join(tmp, 'healthy.csv');
            // Weak cage lines (10 and 20 Hz) that one spectrum of 36 revolutions takes for a defect.
            fs.writeFileSync(f, noise(5898, 1).map((v, i) => {
                const angle = 2 * Math.PI * 10 * i / 4096;
                return v * (1 + 0.1 * Math.cos(angle) + 0.07 * Math.cos(2 * angle));
            }).join('\n'));
            const args = [f, '--rate', '4096', '--rpm', '1500', '--bearing', '9,7.94,39.04', '--band', '500,1500', '--seconds', '1.44'];
            const off = run(...args).stdout;
            off.should.match(/\| healthy\.csv \| unknown \| 1 \| cage 1/);
            off.should.not.match(/averaged/);
            const on = run(...args, '--average-short').stdout;
            on.should.match(/short records averaged/);
            on.should.match(/\| healthy\.csv \| unknown \| 1 \| (?!cage)/);
        });

        it('checks the checksum of a recording that is already there', function () {
            const dir = fs.mkdtempSync(path.join(tmp, 'offline-'));
            const manifest = path.join(dir, 'dataset.json');
            const text = noise(FS, 1).join('\n');
            const record = { file: 'a.csv', url: 'https://example.invalid/a', sha256: sha256(text), sampleRate: FS, rpm: 1500 };
            fs.writeFileSync(manifest, JSON.stringify({ records: [record] }));
            fs.writeFileSync(path.join(dir, record.file), text);
            const same = run(manifest, '--data', dir);
            same.stderr.should.equal('');
            same.status.should.equal(0);
            fs.writeFileSync(path.join(dir, record.file), text + '\n1');
            const other = run(manifest, '--data', dir);
            other.status.should.equal(1);
            other.stderr.should.match(/a\.csv: sha256 differs/);
        });

        it('says what is missing', function () {
            const r = run(path.join(tmp, 'pump.csv'), '--rate', '12000');
            r.status.should.equal(1);
            r.stderr.should.match(/rpm/);
            should(run().status).equal(2);
            run(path.join(tmp, 'pump.csv'), '--rate', '12000', '--rpm', '1500', '--band', ',2000').stderr.should.match(/--band/);
            run(path.join(tmp, 'pump.csv'), '--rate', '12000', '--rpm', '1500', '--band', 'auto').stdout.should.match(/band auto/);
        });
    });
});
