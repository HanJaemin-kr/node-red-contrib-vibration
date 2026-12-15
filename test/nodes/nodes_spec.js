'use strict';

const should = require('should');
const helper = require('node-red-node-test-helper');
const featuresNode = require('../../nodes/vibration-features.js');
const fftNode = require('../../nodes/vibration-fft.js');
const zoneNode = require('../../nodes/vibration-zone.js');

helper.init(require.resolve('node-red'));

function sine(amp, freq, fs, n) {
    return Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / fs));
}

// Resolve with the next message on the helper node, or reject on node error.
function nextMessage(node) {
    return new Promise(resolve => node.once('input', resolve));
}

function nextError(node) {
    return new Promise(resolve => {
        const orig = node.error;
        node.error = function (err, msg) { node.error = orig; resolve({ err, msg }); };
    });
}

describe('vibration nodes', function () {
    before(function (done) { helper.startServer(done); });
    after(function (done) { helper.stopServer(done); });
    afterEach(() => helper.unload());

    describe('vibration-features', function () {
        const flow = extra => [
            Object.assign({ id: 'n1', type: 'vibration-features', wires: [['out']] }, extra),
            { id: 'out', type: 'helper' }
        ];

        it('outputs time-domain features', async function () {
            await helper.load(featuresNode, flow({}));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: sine(2, 50, 5000, 5000) });
            const msg = await p;
            msg.payload.rms.should.be.approximately(Math.SQRT2, 1e-9);
            msg.payload.should.not.have.property('velocityRms');
        });

        it('computes velocity RMS from acceleration using msg.sampleRate', async function () {
            await helper.load(featuresNode, flow({ velocity: true, accelUnit: 'm/s2', fmin: 10, fmax: 1000, decimals: 3 }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: sine(1, 64, 8192, 8192), sampleRate: 8192 });
            const msg = await p;
            const expected = (1 / (2 * Math.PI * 64)) / Math.SQRT2 * 1000;
            msg.payload.velocityRms.should.be.approximately(expected, 0.001);
            msg.payload.velocityBand.should.eql([10, 1000]);
        });

        it('reads and writes configurable properties', async function () {
            await helper.load(featuresNode, flow({ property: 'data.wave', output: 'result' }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ data: { wave: [1, -1, 1, -1] } });
            const msg = await p;
            msg.result.rms.should.equal(1);
        });

        it('reports an error for bad input', async function () {
            await helper.load(featuresNode, flow({}));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: 'not an array' });
            const { err } = await p;
            String(err).should.match(/array of numbers/);
        });

        it('limits the input length with the vibrationMaxSamples setting', async function () {
            helper.settings({ vibrationMaxSamples: 10 });
            try {
                await helper.load(featuresNode, flow({}));
                const n1 = helper.getNode('n1');
                const p = nextError(n1);
                n1.receive({ payload: new Array(20).fill(0.1) });
                const { err } = await p;
                String(err).should.match(/limit is 10/);
            } finally {
                helper.settings({});
            }
        });
    });

    describe('vibration-fft', function () {
        const flow = extra => [
            Object.assign({ id: 'n1', type: 'vibration-fft', sampleRate: 1024, wires: [['out']] }, extra),
            { id: 'out', type: 'helper' }
        ];

        it('reports the dominant frequency', async function () {
            await helper.load(fftNode, flow({ window: 'rectangular', peaks: 2 }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            const a = sine(1, 100, 1024, 1024), b = sine(0.25, 200, 1024, 1024);
            helper.getNode('n1').receive({ payload: a.map((v, i) => v + b[i]) });
            const msg = await p;
            msg.payload.peaks.map(x => x.frequency).should.eql([100, 200]);
            msg.payload.peaks[0].amplitude.should.be.approximately(1, 1e-9);
            msg.payload.should.not.have.property('frequencies');
        });

        it('includes a truncated spectrum on request', async function () {
            await helper.load(fftNode, flow({ includeSpectrum: true, maxFrequency: 100 }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: sine(1, 50, 1024, 1024) });
            const msg = await p;
            msg.payload.frequencies.length.should.equal(101);
            msg.payload.amplitudes.length.should.equal(101);
        });

        it('errors without a sample rate', async function () {
            await helper.load(fftNode, flow({ sampleRate: '' }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: [1, 2, 3, 4] });
            const { err } = await p;
            String(err).should.match(/sample rate/);
        });

        it('limits the input length with the vibrationMaxSamples setting', async function () {
            helper.settings({ vibrationMaxSamples: 10 });
            try {
                await helper.load(fftNode, flow({}));
                const n1 = helper.getNode('n1');
                const p = nextError(n1);
                n1.receive({ payload: new Array(20).fill(0.1) });
                const { err } = await p;
                String(err).should.match(/limit is 10/);
            } finally {
                helper.settings({});
            }
        });
    });

    describe('vibration-zone', function () {
        const flow = extra => [
            Object.assign({ id: 'n1', type: 'vibration-zone', wires: [['out']] }, extra),
            { id: 'out', type: 'helper' }
        ];

        async function classify(cfg, msgs) {
            await helper.load(zoneNode, flow(cfg));
            const out = helper.getNode('out');
            const received = [];
            out.on('input', m => received.push(m));
            for (const m of msgs) { helper.getNode('n1').receive(m); }
            await new Promise(r => setImmediate(r));
            return received;
        }

        it('uses the current preset by default (group 2 rigid)', async function () {
            const [m] = await classify({}, [{ payload: 3.0 }]);
            m.zone.zone.should.equal('C');
            m.zone.boundaries.should.eql([1.4, 2.8, 4.5]);
            m.zone.source.should.containEql({ type: 'preset', preset: 'ISO 20816-3:2022', status: 'current', values: 'industry-cited' });
        });

        it('supports withdrawn presets', async function () {
            const [m] = await classify({ preset: 'iso10816-1-1995', machineClass: 'class2' }, [{ payload: 3.0 }]);
            m.zone.zone.should.equal('C');
            m.zone.source.status.should.equal('withdrawn');
        });

        it('uses custom boundaries when enabled', async function () {
            const [m] = await classify({ custom: true, ab: '1', bc: '2', cd: '3' }, [{ payload: 2.5 }]);
            m.zone.zone.should.equal('C');
            m.zone.source.type.should.equal('custom');
        });

        it('supports a fully custom preset with its own unit', async function () {
            const [m] = await classify({ preset: 'custom', unit: 'g', ab: '0.1', bc: '0.2', cd: '0.3' }, [{ payload: 0.05 }]);
            m.zone.zone.should.equal('A');
            m.zone.unit.should.equal('g');
        });

        it('lets msg.boundaries override the configuration', async function () {
            const [m] = await classify({}, [{ payload: 3.0, boundaries: [5, 6, 7] }]);
            m.zone.zone.should.equal('A');
            m.zone.source.type.should.equal('msg');
        });

        it('requires custom boundaries for presets without bundled values', async function () {
            await helper.load(zoneNode, flow({ preset: 'iso20816-3-ed2', machineClass: 'group2-rigid' }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: 1 });
            const { err } = await p;
            String(err).should.match(/ships no boundary values/);
        });

        it('only sends on zone change per topic when asked', async function () {
            const got = await classify({ onlyOnChange: true }, [
                { topic: 'pump1', payload: 1 },
                { topic: 'pump1', payload: 1.2 },
                { topic: 'pump2', payload: 1.1 },
                { topic: 'pump1', payload: 2 }
            ]);
            got.map(m => m.topic + ':' + m.zone.zone).should.eql(['pump1:A', 'pump2:A', 'pump1:B']);
        });

        it('serves presets to the editor', async function () {
            await helper.load(zoneNode, flow({}));
            const res = await helper.request().get('/vibration-zone/presets').expect(200);
            res.body.presets.map(p => p.id).should.containEql('iso10816-3-2009');
            should.exist(res.body.statusAsOf);
        });
    });
});
