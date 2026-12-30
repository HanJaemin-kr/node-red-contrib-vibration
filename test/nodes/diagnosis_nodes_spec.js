'use strict';

require('should');
const helper = require('node-red-node-test-helper');
const envelopeNode = require('../../nodes/vibration-envelope.js');
const diagnoseNode = require('../../nodes/vibration-diagnose.js');
const { faultOrders } = require('../../lib/bearing');
const sig = require('../signals');

helper.init(require.resolve('node-red'));

function nextMessage(node) {
    return new Promise(resolve => node.once('input', resolve));
}

function nextError(node) {
    return new Promise(resolve => {
        const orig = node.error;
        node.error = function (err, msg) { node.error = orig; resolve({ err, msg }); };
    });
}

const FS = 16384, N = 16384;
const GEOMETRY = { bearingMode: 'geometry', balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04, contactAngle: 0 };

function outerRaceSignal(seed = 21) {
    const bpfo = faultOrders({ balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04 }).BPFO * 25;
    return sig.add(
        sig.tone(N, FS, 25, sig.accelForVelocity(1, 25)),
        sig.impacts(N, FS, { faultHz: bpfo, amp: 0.5 }),
        sig.noise(N, 0.02, seed)
    );
}

describe('diagnosis nodes', function () {
    before(function (done) { helper.startServer(done); });
    after(function (done) { helper.stopServer(done); });
    afterEach(() => helper.unload());

    describe('vibration-envelope', function () {
        const flow = extra => [
            Object.assign({ id: 'n1', type: 'vibration-envelope', sampleRate: FS, bandLow: 2500, bandHigh: 3500, wires: [['out']] }, extra),
            { id: 'out', type: 'helper' }
        ];
        const am = Array.from({ length: N }, (_, i) => {
            const t = i / FS;
            return (1 + 0.5 * Math.sin(2 * Math.PI * 88 * t)) * Math.sin(2 * Math.PI * 3000 * t);
        });

        it('reports the modulation frequency', async function () {
            await helper.load(envelopeNode, flow({ peaks: 1 }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: am });
            const msg = await p;
            msg.payload.band.should.eql([2500, 3500]);
            msg.payload.peaks[0].frequency.should.be.approximately(88, 1);
            msg.payload.should.not.have.property('warnings');
        });

        it('accepts msg.band and warns when clamped', async function () {
            await helper.load(envelopeNode, flow({}));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: am, band: [2500, 9000] });
            const msg = await p;
            msg.payload.band.should.eql([2500, 8192]);
            msg.payload.warnings[0].should.match(/Nyquist/);
        });

        it('does not throw on an invalid band at deploy and errors on the first message', async function () {
            await helper.load(envelopeNode, flow({ bandLow: 3000, bandHigh: 1000 }));
            const n1 = helper.getNode('n1');
            n1.should.be.ok();
            const p = nextError(n1);
            n1.receive({ payload: am });
            const { err } = await p;
            String(err).should.match(/lower than/);
        });

        it('errors on an invalid band', async function () {
            await helper.load(envelopeNode, flow({ bandLow: 3000, bandHigh: 1000 }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: am });
            const { err } = await p;
            String(err).should.match(/lower than/);
        });

        it('limits the input length with the vibrationMaxSamples setting', async function () {
            helper.settings({ vibrationMaxSamples: 10 });
            try {
                await helper.load(envelopeNode, flow({}));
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

    describe('vibration-diagnose', function () {
        const flow = extra => [
            Object.assign({
                id: 'n1', type: 'vibration-diagnose', sampleRate: FS, accelUnit: 'g',
                nominalRpm: 1500, bandLow: 2000, bandHigh: 4000, decimals: 3, wires: [['out']]
            }, GEOMETRY, extra),
            { id: 'out', type: 'helper' }
        ];

        it('diagnoses an outer-race defect', async function () {
            await helper.load(diagnoseNode, flow({}));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: outerRaceSignal() });
            const msg = await p;
            msg.payload.speed.source.should.equal('estimated');
            msg.payload.findings[0].should.containDeep({ fault: 'outer-race', confidence: 'high' });
            msg.payload.bearing.BPFO.order.should.equal(3.585);
        });

        it('uses msg.rpm and msg.bearing overrides', async function () {
            await helper.load(diagnoseNode, flow({ bearingMode: 'none' }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: outerRaceSignal(), rpm: 1500, bearing: { bpfo: 3.585 } });
            const msg = await p;
            msg.payload.speed.source.should.equal('msg');
            Object.keys(msg.payload.bearing).should.eql(['BPFO']);
            msg.payload.findings[0].fault.should.equal('outer-race');
        });

        it('averages records of 30 to 45 revolutions only when switched on', async function () {
            const samples = Math.round(FS * 36 / 25);
            const payload = sig.add(sig.impacts(samples, FS, { faultHz: 3.585 * 25, amp: 0.5 }), sig.noise(samples, 0.1, 21));
            const ratio = async extra => {
                await helper.load(diagnoseNode, flow(extra));
                const p = nextMessage(helper.getNode('out'));
                helper.getNode('n1').receive({ payload, rpm: 1500 });
                const msg = await p;
                await helper.unload();
                return msg.payload.bearing.BPFO.ratio;
            };
            const saved = await ratio({});
            (await ratio({ averageShort: false })).should.equal(saved);
            (await ratio({ averageShort: true })).should.not.equal(saved);
        });

        it('omits findings when switched off', async function () {
            await helper.load(diagnoseNode, flow({ findings: false }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: outerRaceSignal() });
            const msg = await p;
            msg.payload.should.not.have.property('findings');
            msg.payload.should.have.property('bearing');
        });

        it('rejects messages when the bearing settings are invalid', async function () {
            await helper.load(diagnoseNode, flow({ ballDiameter: 50 }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: outerRaceSignal() });
            const { err } = await p;
            String(err).should.match(/smaller than pitchDiameter/);
        });

        it('errors when no speed is available', async function () {
            await helper.load(diagnoseNode, flow({ nominalRpm: '' }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: outerRaceSignal() });
            const { err } = await p;
            String(err).should.match(/shaft speed unknown/);
        });

        const zeros = () => new Array(N).fill(0);

        it('gives no findings for a zero signal', async function () {
            await helper.load(diagnoseNode, flow({}));
            const p = nextMessage(helper.getNode('out'));
            helper.getNode('n1').receive({ payload: zeros() });
            const msg = await p;
            msg.payload.findings.should.eql([]);
        });

        it('applies the decimals setting', async function () {
            await helper.load(diagnoseNode, flow({ decimals: 2 }));
            const p = nextMessage(helper.getNode('out'));
            helper.getNode('n1').receive({ payload: outerRaceSignal() });
            const msg = await p;
            const check = v => {
                if (typeof v === 'number') { (Math.abs(v * 100 - Math.round(v * 100)) < 1e-6).should.be.true(); }
                else if (v && typeof v === 'object') { Object.values(v).forEach(check); }
            };
            check(msg.payload);
        });

        it('leaves amplitudes unrounded when decimals is empty', async function () {
            await helper.load(diagnoseNode, flow({ decimals: '' }));
            const p = nextMessage(helper.getNode('out'));
            helper.getNode('n1').receive({ payload: sig.noise(16384, 0.0005, 3) });
            const msg = await p;
            const a = msg.payload.bearing.BPFO.amp;
            a.should.be.above(0);
            (Math.abs(a * 1000 - Math.round(a * 1000)) > 1e-9).should.be.true();
        });

        it('errors when orders mode has no orders', async function () {
            await helper.load(diagnoseNode, flow({ bearingMode: 'orders', bpfo: '', bpfi: '', bsf: '', ftf: '' }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: outerRaceSignal() });
            const { err } = await p;
            String(err).should.match(/geometry/);
        });

        it('accepts msg.band', async function () {
            await helper.load(diagnoseNode, flow({}));
            const p = nextMessage(helper.getNode('out'));
            helper.getNode('n1').receive({ payload: outerRaceSignal(), band: [2000, 4000] });
            const msg = await p;
            msg.payload.envelope.band.should.eql([2000, 4000]);
            const p2 = nextMessage(helper.getNode('out'));
            helper.getNode('n1').receive({ payload: outerRaceSignal(), band: [1000, 3000] });
            (await p2).payload.envelope.band.should.eql([1000, 3000]);
            const p3 = nextMessage(helper.getNode('out'));
            helper.getNode('n1').receive({ payload: outerRaceSignal(), band: 'auto' });
            const auto = (await p3).payload;
            auto.envelope.band.should.not.eql([2000, 4000]);
            auto.findings[0].fault.should.equal('outer-race');
        });

        it('shows a ring status with a warning count', async function () {
            await helper.load(diagnoseNode, flow({}));
            const n1 = helper.getNode('n1');
            const statuses = [];
            const orig = n1.status;
            n1.status = function (s) { statuses.push(s); return orig.apply(this, arguments); };
            const p = nextMessage(helper.getNode('out'));
            n1.receive({ payload: sig.noise(16384, 0.02, 15) });
            const msg = await p;
            msg.payload.warnings.length.should.equal(1);
            const last = statuses[statuses.length - 1];
            last.shape.should.equal('ring');
            last.text.should.match(/ · 1 warning$/);
        });

        it('limits the input length with the vibrationMaxSamples setting', async function () {
            helper.settings({ vibrationMaxSamples: 1000 });
            try {
                await helper.load(diagnoseNode, flow({}));
                const n1 = helper.getNode('n1');
                const p = nextError(n1);
                n1.receive({ payload: new Array(2000).fill(0.1) });
                const { err } = await p;
                String(err).should.match(/limit is 1000/);
            } finally {
                helper.settings({});
            }
        });

        describe('several axes', function () {
            const quiet = () => sig.add(sig.tone(N, FS, 25, sig.accelForVelocity(1, 25)), sig.noise(N, 0.02, 41));

            it('diagnoses each axis and names it in the findings and the status', async function () {
                await helper.load(diagnoseNode, flow({}));
                const n1 = helper.getNode('n1');
                const statuses = [];
                const orig = n1.status;
                n1.status = function (s) { statuses.push(s); return orig.apply(this, arguments); };
                const p = nextMessage(helper.getNode('out'));
                n1.receive({ payload: { x: quiet(), y: outerRaceSignal() }, rpm: 1500 });
                const { payload } = await p;
                Object.keys(payload.axes).should.eql(['x', 'y']);
                payload.axes.x.findings.should.eql([]);
                payload.findings.map(f => [f.axis, f.fault]).should.eql([['y', 'outer-race']]);
                payload.changed.should.equal(true);
                statuses[statuses.length - 1].should.eql({ fill: 'red', shape: 'dot', text: 'y: outer-race (high) · 1500 rpm' });
            });

            it('counts a finding on another axis as changed', async function () {
                await helper.load(diagnoseNode, flow({}));
                const out = helper.getNode('out');
                const changed = [];
                for (const payload of [{ x: outerRaceSignal(), y: quiet() }, { x: outerRaceSignal(), y: quiet() }, { x: quiet(), y: outerRaceSignal() }]) {
                    const p = nextMessage(out);
                    helper.getNode('n1').receive({ payload });
                    changed.push((await p).payload.changed);
                }
                changed.should.eql([true, false, true]);
            });

            it('writes flat numbers for each axis', async function () {
                await helper.load(diagnoseNode, flow({ format: 'flat' }));
                const p = nextMessage(helper.getNode('out'));
                helper.getNode('n1').receive({ payload: { x: quiet(), y: outerRaceSignal() } });
                (await p).payload.should.containEql({ x_worstLevel: 0, y_level_outer_race: 2, level_outer_race: 2, worstLevel: 2 });
            });

            it('names the axis of invalid samples', async function () {
                await helper.load(diagnoseNode, flow({}));
                const n1 = helper.getNode('n1');
                const p = nextError(n1);
                n1.receive({ payload: { x: quiet(), y: [1, NaN] } });
                String((await p).err).should.match(/y: input\[1\] is not a finite number/);
            });

            it('names the axis that cannot be analyzed', async function () {
                await helper.load(diagnoseNode, flow({}));
                const n1 = helper.getNode('n1');
                const p = nextError(n1);
                n1.receive({ payload: { x: quiet(), y: [1] } });
                String((await p).err).should.match(/y: need at least 2 samples/);
            });

            it('sums up only the axes of the message', async function () {
                await helper.load(diagnoseNode, flow({ format: 'flat' }));
                const received = [];
                for (const payload of [{ x: quiet(), y: outerRaceSignal() }, { x: quiet() }]) {
                    const p = nextMessage(helper.getNode('out'));
                    helper.getNode('n1').receive({ payload });
                    received.push((await p).payload);
                }
                received.map(flat => flat.worstLevel).should.eql([2, 0]);
                received[0].should.have.property('y_worstLevel', 2);
                Object.keys(received[1]).filter(key => key.startsWith('y_')).should.eql([]);
            });
        });

        describe('changed findings', function () {
            const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

            it('flags the first message and then unchanged findings', async function () {
                await helper.load(diagnoseNode, flow({}));
                const n1 = helper.getNode('n1');
                const out = helper.getNode('out');
                let p = nextMessage(out);
                n1.receive({ payload: outerRaceSignal() });
                (await p).payload.changed.should.equal(true);
                p = nextMessage(out);
                n1.receive({ payload: outerRaceSignal() });
                (await p).payload.changed.should.equal(false);
            });

            it('sends only on change when onlyOnChange is set', async function () {
                await helper.load(diagnoseNode, flow({ onlyOnChange: true }));
                const n1 = helper.getNode('n1');
                const received = [];
                helper.getNode('out').on('input', m => received.push(m));
                n1.receive({ payload: outerRaceSignal() });
                await wait(300);
                n1.receive({ payload: outerRaceSignal() });
                await wait(300);
                received.length.should.equal(1);
                received[0].payload.changed.should.equal(true);
                n1.receive({ payload: sig.noise(16384, 0.02, 15) });
                await wait(300);
                received.length.should.equal(2);
                received[1].payload.findings.should.eql([]);
                received[1].payload.changed.should.equal(true);
            });

            it('tracks topics independently', async function () {
                await helper.load(diagnoseNode, flow({}));
                const n1 = helper.getNode('n1');
                const out = helper.getNode('out');
                let p = nextMessage(out);
                n1.receive({ payload: outerRaceSignal(), topic: 'A' });
                (await p).payload.changed.should.equal(true);
                p = nextMessage(out);
                n1.receive({ payload: outerRaceSignal(), topic: 'B' });
                (await p).payload.changed.should.equal(true);
                p = nextMessage(out);
                n1.receive({ payload: outerRaceSignal(), topic: 'A' });
                (await p).payload.changed.should.equal(false);
            });

            it('adds no changed flag when findings are off', async function () {
                await helper.load(diagnoseNode, flow({ findings: false, onlyOnChange: true }));
                const out = helper.getNode('out');
                for (let i = 0; i < 2; i++) {
                    const p = nextMessage(out);
                    helper.getNode('n1').receive({ payload: outerRaceSignal() });
                    (await p).payload.should.not.have.property('changed');
                }
            });
        });

        it('accepts displacement input in um', async function () {
            await helper.load(diagnoseNode, flow({ accelUnit: 'um' }));
            const um = 6 * Math.SQRT2 / 1000 / (2 * Math.PI * 25) * 1e6;
            const p = nextMessage(helper.getNode('out'));
            helper.getNode('n1').receive({ payload: sig.add(sig.tone(N, FS, 25, um), sig.noise(N, 0.05, 6)) });
            const msg = await p;
            msg.payload.findings[0].fault.should.equal('unbalance');
            msg.payload.warnings.join(' ').should.match(/displacement input/);
        });

        it('rejects an invalid msg.bearing', async function () {
            await helper.load(diagnoseNode, flow({}));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: outerRaceSignal(), bearing: { bpfo: -1 } });
            const { err } = await p;
            String(err).should.match(/bpfo/);
        });
    });
});
