'use strict';

const should = require('should');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { readMat } = require('../../bench/lib/mat');
const { fromMat, fromText } = require('../../bench/lib/read');
const { loadManifest, download } = require('../../bench/lib/manifest');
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

function int32(...v) { return Buffer.from(Int32Array.from(v).buffer); }

function matrix(name, values, dims = [values.length, 1], cls = 6) {
    return el(14, Buffer.concat([
        el(6, int32(cls, 0)), el(5, int32(...dims)), el(1, Buffer.from(name)),
        el(9, Buffer.from(Float64Array.from(values).buffer))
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
            [...readMat(mat(matrix('s', [1], [1, 1], 2), matrix('a', [1, 2]))).keys()].should.eql(['a']);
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

        it('reads text with and without a header', function () {
            fromText('1\n2\n\n3\n').should.eql([1, 2, 3]);
            fromText('unit: g\ntime,"x"\n0,1.5\n1,2e-1\n', 'x').should.eql([1.5, 0.2]);
            fromText('time;x\r\n0;7\r\n', '2').should.eql([7]);
            fromText('0 1\n1 2\n', 2).should.eql([1, 2]);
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
        });

        it('does not download outside the data directory', async function () {
            await download([{ ...ok, file: '../a.csv', url: 'https://example.invalid/a' }], tmp).should.be.rejectedWith(/outside/);
        });

        it('ships a valid CWRU dataset', function () {
            loadManifest(path.join(__dirname, '../../bench/datasets/cwru.json')).records.should.have.length(64);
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

        it('says what is missing', function () {
            const r = run(path.join(tmp, 'pump.csv'), '--rate', '12000');
            r.status.should.equal(1);
            r.stderr.should.match(/rpm/);
            should(run().status).equal(2);
        });
    });
});
