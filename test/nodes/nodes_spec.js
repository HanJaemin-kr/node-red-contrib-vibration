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

        it('reports the velocity band clamped to Nyquist with a warning', async function () {
            await helper.load(featuresNode, flow({ velocity: true, accelUnit: 'm/s2', fmin: 10, fmax: 1000 }));
            const n1 = helper.getNode('n1');
            const out = helper.getNode('out');
            const statuses = [];
            const orig = n1.status;
            n1.status = function (s) { statuses.push(s); return orig.apply(this, arguments); };
            const p = nextMessage(out);
            n1.receive({ payload: sine(1, 64, 1000, 1000), sampleRate: 1000 });
            const msg = await p;
            msg.payload.velocityBand.should.eql([10, 500]);
            msg.payload.warnings.should.eql(['velocity band high 1000 Hz clamped to Nyquist 500 Hz']);
            const last = statuses[statuses.length - 1];
            last.fill.should.equal('yellow');
            last.text.should.match(/1 warning/);
        });

        it('has no warnings when the band fits below Nyquist', async function () {
            await helper.load(featuresNode, flow({ velocity: true, accelUnit: 'm/s2', fmin: 10, fmax: 1000 }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: sine(1, 64, 4096, 4096), sampleRate: 4096 });
            const msg = await p;
            msg.payload.velocityBand.should.eql([10, 1000]);
            msg.payload.should.not.have.property('warnings');
        });

        it('explains a velocity band above Nyquist', async function () {
            await helper.load(featuresNode, flow({ velocity: true }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: sine(1, 5, 20, 40), sampleRate: 20 });
            const { err } = await p;
            String(err).should.match(/at or above Nyquist 10 Hz.*raise the sample rate/);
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
            msg.payload.should.not.have.property('bands');
        });

        it('outputs the RMS of configured bands, in Hz or orders of msg.rpm', async function () {
            await helper.load(fftNode, flow({
                decimals: 6,
                bands: [
                    { name: 'low', fromHz: 50, toHz: 150 },
                    { name: 'high', fromHz: 150, toHz: 400 },
                    { name: '2X', fromOrder: 1.5, toOrder: 2.5 }
                ]
            }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            const a = sine(1, 100, 1024, 1024), b = sine(0.5, 200, 1024, 1024);
            helper.getNode('n1').receive({ payload: a.map((v, i) => v + b[i]), rpm: 6000 });
            const msg = await p;
            msg.payload.bands.map(x => x.name).should.eql(['low', 'high', '2X']);
            msg.payload.bands[0].should.eql({ name: 'low', fromHz: 50, toHz: 150, rms: 0.707107 });
            msg.payload.bands[1].rms.should.equal(0.353553);
            msg.payload.bands[2].should.eql({ name: '2X', fromOrder: 1.5, toOrder: 2.5, fromHz: 150, toHz: 250, rms: 0.353553 });
        });

        it('lets msg.bands override the configured bands', async function () {
            await helper.load(fftNode, flow({ bands: [{ name: 'cfg', fromHz: 1, toHz: 10 }] }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: sine(2, 64, 1024, 1024), bands: [{ name: 'msg', fromHz: 60, toHz: 70 }] });
            const msg = await p;
            msg.payload.bands.length.should.equal(1);
            msg.payload.bands[0].name.should.equal('msg');
            msg.payload.bands[0].rms.should.be.approximately(Math.SQRT2, 1e-9);
        });

        it('reports bad bands and order bands without msg.rpm', async function () {
            await helper.load(fftNode, flow({ bands: [{ name: '1X', fromOrder: 0.5, toOrder: 1.5 }] }));
            const n1 = helper.getNode('n1');
            let p = nextError(n1);
            n1.receive({ payload: sine(1, 50, 1024, 1024) });
            String((await p).err).should.match(/1X.*msg\.rpm/);
            p = nextError(n1);
            n1.receive({ payload: sine(1, 50, 1024, 1024), bands: [{ fromHz: 20, toHz: 10 }] });
            String((await p).err).should.match(/msg\.bands: band 1: fromHz must be lower than toHz/);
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

        it('classifies against a configured baseline with the default ratios', async function () {
            const [m] = await classify({ preset: 'baseline', baseline: '2', unit: 'mm/s' }, [{ payload: 3.0 }]);
            m.zone.zone.should.equal('C');
            m.zone.boundaries.should.eql([2.5, 3, 4]);
            m.zone.unit.should.equal('mm/s');
            m.zone.source.should.eql({ type: 'baseline', baseline: 2, ratios: [1.25, 1.5, 2], from: 'config' });
        });

        it('takes the baseline from msg.baseline with custom ratios', async function () {
            const got = await classify({ preset: 'baseline', baseline: '', rab: '1.5', rbc: '2', rcd: '3' }, [
                { payload: 2.5, baseline: '1' },
                { payload: 2.5, baseline: 2 }
            ]);
            got.map(m => m.zone.zone).should.eql(['C', 'A']);
            got[0].zone.boundaries.should.eql([1.5, 2, 3]);
            got[0].zone.source.should.containEql({ type: 'baseline', baseline: 1, from: 'msg' });
        });

        it('ignores the custom boundaries checkbox in baseline mode', async function () {
            const [m] = await classify({ preset: 'baseline', baseline: '2', custom: true, ab: '10', bc: '20', cd: '30' }, [{ payload: 3.0 }]);
            m.zone.zone.should.equal('C');
            m.zone.source.type.should.equal('baseline');
        });

        it('ignores msg.baseline outside baseline mode', async function () {
            const [m] = await classify({}, [{ payload: 3.0, baseline: 100 }]);
            m.zone.zone.should.equal('C');
            m.zone.source.type.should.equal('preset');
        });

        it('reports a missing or bad baseline', async function () {
            await helper.load(zoneNode, flow({ preset: 'baseline', baseline: '' }));
            const n1 = helper.getNode('n1');
            let p = nextError(n1);
            n1.receive({ payload: 1 });
            String((await p).err).should.match(/no baseline/);
            p = nextError(n1);
            n1.receive({ payload: 1, baseline: -1 });
            String((await p).err).should.match(/msg\.baseline: baseline must be a positive number/);
        });

        it('rejects ratios that are not increasing', async function () {
            await helper.load(zoneNode, flow({ preset: 'baseline', baseline: '2', rab: '2', rbc: '1.5', rcd: '3' }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: 1, baseline: 2 });
            String((await p).err).should.match(/ratios must be strictly increasing/);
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

        it('remembers a bounded number of topics for change detection', async function () {
            const msgs = [{ topic: 'first', payload: 1 }];
            for (let i = 0; i < 1000; i++) { msgs.push({ topic: 't' + i, payload: 1 }); }
            msgs.push({ topic: 'first', payload: 1 });
            const got = await classify({ onlyOnChange: true }, msgs);
            // 'first' was forgotten after 1000 newer topics, so it counts as changed again
            got.length.should.equal(1002);
            got[got.length - 1].topic.should.equal('first');
        });

        it('holds a zone within the hysteresis margin and sends one message per zone change', async function () {
            // Group 2 rigid: B/C at 2.8 mm/s, so with 5 % zone C is left below 2.66.
            const got = await classify({ onlyOnChange: true, hysteresis: '5' },
                [2.0, 2.9, 2.79, 2.81, 2.7, 2.85, 2.67, 2.79, 2.6].map(payload => ({ topic: 'pump1', payload })));
            got.map(m => m.zone.zone + ':' + m.zone.value).should.eql(['B:2', 'C:2.9', 'B:2.6']);
        });

        it('keeps hysteresis state per topic, also without change detection', async function () {
            const got = await classify({ hysteresis: '5' }, [
                { topic: 'pump1', payload: 2.9 },
                { topic: 'pump2', payload: 2.79 },
                { topic: 'pump1', payload: 2.79 }
            ]);
            got.map(m => m.topic + ':' + m.zone.zone).should.eql(['pump1:C', 'pump2:B', 'pump1:C']);
            got[2].zone.changed.should.be.false();
        });

        it('forgets hysteresis state with the bounded topic memory', async function () {
            const msgs = [{ topic: 'first', payload: 2.9 }];
            for (let i = 0; i < 1000; i++) { msgs.push({ topic: 't' + i, payload: 1 }); }
            msgs.push({ topic: 'first', payload: 2.79 });
            const got = await classify({ hysteresis: '5' }, msgs);
            // 'first' was forgotten after 1000 newer topics, so 2.79 is classified as if it were new
            got[got.length - 1].zone.should.containEql({ zone: 'B', changed: true });
        });

        it('flips at every crossing without hysteresis', async function () {
            const values = [2.79, 2.81, 2.79, 2.81];
            for (const hysteresis of [undefined, '', '0']) {
                const got = await classify({ onlyOnChange: true, hysteresis }, values.map(payload => ({ payload })));
                got.map(m => m.zone.zone).should.eql(['B', 'C', 'B', 'C']);
                await helper.unload();
            }
        });

        it('rejects a hysteresis outside 0 to 100 %', async function () {
            for (const hysteresis of ['100', '-1', 'abc']) {
                await helper.load(zoneNode, flow({ hysteresis }));
                const n1 = helper.getNode('n1');
                const p = nextError(n1);
                n1.receive({ payload: 1 });
                String((await p).err).should.match(/hysteresis must be from 0 up to \(not including\) 100 %/);
                await helper.unload();
            }
        });

        it('serves presets to the editor', async function () {
            await helper.load(zoneNode, flow({}));
            const res = await helper.request().get('/vibration-zone/presets').expect(200);
            res.body.presets.map(p => p.id).should.containEql('iso10816-3-2009');
            should.exist(res.body.statusAsOf);
        });
    });
});
