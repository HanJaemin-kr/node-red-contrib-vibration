'use strict';

require('should');
const helper = require('node-red-node-test-helper');
const featuresNode = require('../../nodes/vibration-features.js');
const fftNode = require('../../nodes/vibration-fft.js');
const envelopeNode = require('../../nodes/vibration-envelope.js');
const diagnoseNode = require('../../nodes/vibration-diagnose.js');
const trendNode = require('../../nodes/vibration-trend.js');
const sig = require('../signals');

helper.init(require.resolve('node-red'));

const FS = 16384, N = 16384;
const nextMessage = node => new Promise(resolve => node.once('input', resolve));
const flow = (type, extra) => [
    Object.assign({ id: 'n1', type, wires: [['out']] }, extra),
    { id: 'out', type: 'helper' }
];
async function run(node, type, config, msg) {
    await helper.load(node, flow(type, config));
    const p = nextMessage(helper.getNode('out'));
    helper.getNode('n1').receive(msg);
    return p;
}
const wave = () => sig.tone(N, FS, 100, 1);

describe('output formats', function () {
    before(function (done) { helper.startServer(done); });
    after(function (done) { helper.stopServer(done); });
    afterEach(() => helper.unload());

    it('features: flat output and tags from topic', async function () {
        const msg = await run(featuresNode, 'vibration-features', { format: 'flat' }, { payload: wave(), topic: 'pump-1' });
        msg.payload.rms.should.be.approximately(Math.SQRT1_2, 1e-6);
        Object.values(msg.payload).every(v => typeof v === 'number').should.be.true();
        msg.tags.should.eql({ topic: 'pump-1' });
    });

    it('features: default output is unchanged and sets no tags', async function () {
        const msg = await run(featuresNode, 'vibration-features', {}, { payload: wave(), topic: 'pump-1' });
        msg.payload.should.have.property('rms');
        msg.should.not.have.property('tags');
    });

    it('features: no tags without a topic', async function () {
        const msg = await run(featuresNode, 'vibration-features', { format: 'flat' }, { payload: wave() });
        msg.should.not.have.property('tags');
    });

    it('fft: flat output', async function () {
        const msg = await run(fftNode, 'vibration-fft', { format: 'flat', sampleRate: FS, peaks: 2 }, { payload: wave(), topic: 'a' });
        msg.payload.peak1_freq.should.be.approximately(100, 1);
        msg.payload.should.not.have.property('peaks');
        msg.tags.should.eql({ topic: 'a' });
    });

    it('fft: series output respects maxFrequency and decimals', async function () {
        const msg = await run(fftNode, 'vibration-fft', { format: 'series', sampleRate: FS, maxFrequency: 300, decimals: 2 }, { payload: wave() });
        msg.payload.should.be.an.Array();
        msg.payload[0].should.have.properties(['x', 'y']);
        msg.payload[msg.payload.length - 1].x.should.not.be.above(300);
        const top = msg.payload.reduce((a, b) => (b.y > a.y ? b : a));
        top.x.should.be.approximately(100, 1);
        msg.should.not.have.property('tags');
    });

    it('fft: series output works with a custom output property', async function () {
        const msg = await run(fftNode, 'vibration-fft', { format: 'series', sampleRate: FS, maxFrequency: 300, output: 'chart' }, { payload: wave() });
        msg.chart.should.be.an.Array();
        msg.payload.should.be.an.Array(); // input untouched
        msg.payload.length.should.equal(N);
    });

    it('envelope: flat and series output', async function () {
        const am = Array.from({ length: N }, (_, i) => (1 + 0.5 * Math.sin(2 * Math.PI * 88 * i / FS)) * Math.sin(2 * Math.PI * 3000 * i / FS));
        const cfg = { sampleRate: FS, bandLow: 2500, bandHigh: 3500, peaks: 1 };
        const flat = await run(envelopeNode, 'vibration-envelope', Object.assign({ format: 'flat' }, cfg), { payload: am, topic: 'm' });
        flat.payload.peak1_freq.should.be.approximately(88, 1);
        flat.payload.bandLow.should.equal(2500);
        flat.tags.should.eql({ topic: 'm' });
        await helper.unload();
        const series = await run(envelopeNode, 'vibration-envelope', Object.assign({ format: 'series', maxFrequency: 500 }, cfg), { payload: am });
        const top = series.payload.reduce((a, b) => (b.y > a.y ? b : a));
        top.x.should.be.approximately(88, 1);
    });

    it('diagnose: flat output has numeric fields and fault levels', async function () {
        const cfg = { format: 'flat', sampleRate: FS, nominalRpm: 1500, bearingMode: 'none' };
        const msg = await run(diagnoseNode, 'vibration-diagnose', cfg, { payload: sig.tone(N, FS, 25, sig.accelForVelocity(5, 25)), topic: 'fan' });
        Object.values(msg.payload).every(v => typeof v === 'number').should.be.true();
        msg.payload.x1.should.be.approximately(5, 0.3);
        msg.payload.level_unbalance.should.equal(1);
        msg.payload.worstLevel.should.equal(1);
        msg.tags.should.eql({ topic: 'fan' });
    });

    it('flat output keeps tags set earlier in the flow and ignores object topics', async function () {
        let msg = await run(featuresNode, 'vibration-features', { format: 'flat' }, { payload: wave(), topic: 'p', tags: { site: 'a' } });
        msg.tags.should.eql({ topic: 'p', site: 'a' });
        await helper.unload();
        msg = await run(featuresNode, 'vibration-features', { format: 'flat' }, { payload: wave(), topic: { not: 'a string' } });
        msg.should.not.have.property('tags');
    });

    it('features: flat output is rounded by decimals', async function () {
        const msg = await run(featuresNode, 'vibration-features', { format: 'flat', decimals: 2 }, { payload: wave() });
        msg.payload.rms.should.equal(0.71);
    });

    it('fft: series is independent of includeSpectrum', async function () {
        const msg = await run(fftNode, 'vibration-fft', { format: 'series', includeSpectrum: true, sampleRate: FS, maxFrequency: 300 }, { payload: wave() });
        msg.payload.should.be.an.Array();
        msg.payload.length.should.be.above(1);
    });

    it('diagnose: flat output with decimals and send-on-change keeps working', async function () {
        const cfg = { format: 'flat', sampleRate: FS, nominalRpm: 1500, bearingMode: 'none', decimals: 1, onlyOnChange: true };
        const x = sig.tone(N, FS, 25, sig.accelForVelocity(5, 25));
        await helper.load(diagnoseNode, flow('vibration-diagnose', cfg));
        const out = helper.getNode('out');
        const received = [];
        out.on('input', m => received.push(m));
        helper.getNode('n1').receive({ payload: x, topic: 'fan' });
        helper.getNode('n1').receive({ payload: x, topic: 'fan' });
        await new Promise(resolve => setTimeout(resolve, 600));
        received.length.should.equal(1);
        received[0].payload.x1.should.equal(Math.round(received[0].payload.x1 * 10) / 10);
    });

    it('trend: flat output and tags from topic', async function () {
        const msg = await run(trendNode, 'vibration-trend', { format: 'flat' }, { payload: 2.5, topic: 'pump-1' });
        msg.payload.should.eql({ value: 2.5, ewma: 2.5, slopePerHour: 0, count: 1 });
        msg.tags.should.eql({ topic: 'pump-1' });
    });

    it('trend: default format keeps object output and sets no tags', async function () {
        const msg = await run(trendNode, 'vibration-trend', {}, { payload: 2.5, topic: 'pump-1' });
        msg.payload.should.eql({ value: 2.5, ewma: 2.5, slopePerHour: 0, count: 1 });
        msg.should.not.have.property('tags');
    });

    it('unknown format values fall back to the object output', async function () {
        const msg = await run(featuresNode, 'vibration-features', { format: 'series' }, { payload: wave() });
        msg.payload.should.have.property('rms');
    });
});
