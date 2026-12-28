'use strict';

require('should');
const { flatFeatures, flatSpectrum, flatDiagnosis, tagsFromTopic, setTags, levelField, spectrumEnd, spectrumSeries, resolveFormat } = require('../../lib/format');
const { features } = require('../../lib/stats');
const { spectrum, peaks } = require('../../lib/fft');
const { analyze, analyzeAxes } = require('../../lib/diagnose');
const { faultOrders } = require('../../lib/bearing');
const sig = require('../signals');

const FS = 16384, N = 16384;
const BEARING = { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04 };

function allNumbers(obj) {
    return Object.keys(obj).every(k => typeof obj[k] === 'number' && Number.isFinite(obj[k]));
}

describe('lib/format', function () {
    it('flatFeatures keeps every statistic as a number', function () {
        const r = features(sig.tone(1000, 1000, 50, 2), {});
        r.velocityRms = 3.2;
        r.velocityBand = [10, 1000];
        const flat = flatFeatures(r);
        allNumbers(flat).should.be.true();
        flat.rms.should.equal(r.rms);
        flat.velocityRms.should.equal(3.2);
        flat.velocityBandLow.should.equal(10);
        flat.velocityBandHigh.should.equal(1000);
        flat.should.not.have.property('velocityBand');
    });

    it('flatSpectrum names peaks by rank', function () {
        const spec = spectrum(sig.tone(N, FS, 100, 1), FS, { window: 'hann' });
        const flat = flatSpectrum({ sampleRate: FS, nfft: spec.nfft, resolution: spec.resolution, band: [500, 2000], peaks: peaks(spec, 2) });
        allNumbers(flat).should.be.true();
        flat.peak1_freq.should.be.approximately(100, 1);
        flat.peak1_amp.should.be.approximately(1, 0.05);
        flat.should.have.property('peak2_freq');
        flat.bandLow.should.equal(500);
        flat.bandHigh.should.equal(2000);
    });

    it('flatDiagnosis is a flat object of numbers with fault levels', function () {
        const bpfo = faultOrders(BEARING).BPFO * 25;
        const x = sig.add(
            sig.tone(N, FS, 25, sig.accelForVelocity(1, 25)),
            sig.impacts(N, FS, { faultHz: bpfo, amp: 0.5 }),
            sig.noise(N, 0.02, 21)
        );
        const result = analyze(x, FS, { nominalRpm: 1500, bearing: BEARING, band: [2500, 3500] });
        const flat = flatDiagnosis(result);
        allNumbers(flat).should.be.true();
        flat.speedRpm.should.be.approximately(1500, 30);
        flat.BPFO_ratio.should.be.above(3);
        flat.level_outer_race.should.equal(2);
        flat.level_inner_race.should.equal(0);
        flat.worstLevel.should.equal(2);
        flat.findingCount.should.equal(result.findings.length);
        for (const fault of ['outer-race', 'inner-race', 'ball', 'cage', 'unbalance', 'misalignment']) {
            flat.should.have.property(levelField(fault));
        }
    });

    it('flatDiagnosis names the fields of each axis and gives the worst levels of all', function () {
        const opts = { nominalRpm: 1500, bearing: BEARING, band: [2500, 3500] };
        const x = sig.add(sig.tone(N, FS, 25, sig.accelForVelocity(6, 25)), sig.noise(N, 0.02, 21));
        const y = sig.add(sig.tone(N, FS, 25, sig.accelForVelocity(1, 25)), sig.noise(N, 0.02, 22));
        const flat = flatDiagnosis(analyzeAxes({ x, y }, FS, opts));
        allNumbers(flat).should.be.true();
        const one = flatDiagnosis(analyze(x, FS, opts));
        for (const key of Object.keys(one)) { flat['x_' + key].should.equal(one[key]); }
        flat.should.containEql({ y_worstLevel: 0, level_unbalance: 1, worstLevel: 1, findingCount: 1 });
        flat.should.not.have.property('speedRpm');
        flatDiagnosis(analyzeAxes({ x, y }, FS, Object.assign({ findings: false }, opts))).should.not.have.property('worstLevel');
    });

    it('flatDiagnosis has no level fields when findings are off', function () {
        const result = analyze(sig.tone(N, FS, 25, 1), FS, { nominalRpm: 1500, findings: false });
        const flat = flatDiagnosis(result);
        allNumbers(flat).should.be.true();
        flat.should.not.have.property('worstLevel');
        flat.should.have.property('x1');
    });

    it('tagsFromTopic', function () {
        tagsFromTopic('pump-1').should.eql({ topic: 'pump-1' });
        tagsFromTopic(7).should.eql({ topic: '7' });
        (tagsFromTopic(undefined) === null).should.be.true();
        (tagsFromTopic('') === null).should.be.true();
    });

    it('tagsFromTopic ignores topics that are not scalars', function () {
        (tagsFromTopic({ a: 1 }) === null).should.be.true();
        (tagsFromTopic(['a']) === null).should.be.true();
        (tagsFromTopic(null) === null).should.be.true();
        tagsFromTopic(false).should.eql({ topic: 'false' });
    });

    it('setTags merges with tags set earlier and keeps them when the topic is unusable', function () {
        const msg = { topic: 'pump-1', tags: { site: 'plant-a' } };
        setTags(msg);
        msg.tags.should.eql({ topic: 'pump-1', site: 'plant-a' });
        const own = { topic: 'pump-1', tags: { topic: 'custom' } };
        setTags(own);
        own.tags.topic.should.equal('custom');
        const none = { tags: { site: 'plant-a' } };
        setTags(none);
        none.tags.should.eql({ site: 'plant-a' });
        const bad = { topic: 'x', tags: ['not', 'an', 'object'] };
        setTags(bad);
        bad.tags.should.eql({ topic: 'x' });
    });

    it('levelField gives names that need no quoting in InfluxQL', function () {
        levelField('outer-race').should.equal('level_outer_race');
        levelField('unbalance').should.equal('level_unbalance');
    });

    it('flatDiagnosis skips bearing orders that cannot be resolved', function () {
        const result = analyze(sig.tone(N, FS, 25, 1), FS, { nominalRpm: 1500, bearing: BEARING });
        result.bearing.BPFO = null;
        const flat = flatDiagnosis(result);
        allNumbers(flat).should.be.true();
        flat.should.not.have.property('BPFO_ratio');
        flat.should.have.property('BPFI_ratio');
    });

    it('flatSpectrum of a result without peaks has only the metadata', function () {
        const flat = flatSpectrum({ sampleRate: 100, nfft: 128, resolution: 0.78, peaks: [] });
        Object.keys(flat).sort().should.eql(['nfft', 'resolution', 'sampleRate']);
    });

    it('spectrumSeries limits to maxFrequency and rounds', function () {
        const spec = spectrum(sig.tone(N, FS, 100, 1), FS, { window: 'hann' });
        const series = spectrumSeries(spec, 200, v => Math.round(v * 100) / 100);
        series.length.should.equal(spectrumEnd(spec, 200));
        series[series.length - 1].x.should.not.be.above(200);
        series.every(p => typeof p.x === 'number' && typeof p.y === 'number').should.be.true();
        const top = series.reduce((a, b) => (b.y > a.y ? b : a));
        top.x.should.be.approximately(100, 1);
        spectrumSeries(spec, null, v => v).length.should.equal(spec.frequencies.length);
    });

    it('resolveFormat falls back to object', function () {
        resolveFormat('flat', ['object', 'flat']).should.equal('flat');
        resolveFormat('series', ['object', 'flat']).should.equal('object');
        resolveFormat(undefined, ['object', 'flat']).should.equal('object');
    });
});
