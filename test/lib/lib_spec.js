'use strict';

const should = require('should');
const { features } = require('../../lib/stats');
const fft = require('../../lib/fft');
const zones = require('../../lib/zones');
const { toSamples, resolveSampleRate, roundDeep, num, MAX_SAMPLES, resolveMaxSamples } = require('../../lib/input');

function sine({ amp = 1, freq, fs, n, offset = 0 }) {
    return Array.from({ length: n }, (_, i) => offset + amp * Math.sin((2 * Math.PI * freq * i) / fs));
}

describe('lib/stats features', function () {
    it('computes RMS, peak and crest factor of a sine', function () {
        const f = features(sine({ amp: 2, freq: 50, fs: 5000, n: 5000 }));
        f.rms.should.be.approximately(2 / Math.SQRT2, 1e-9);
        f.peak.should.be.approximately(2, 1e-9);
        f.crestFactor.should.be.approximately(Math.SQRT2, 1e-6);
        f.kurtosis.should.be.approximately(1.5, 1e-6);
        f.skewness.should.be.approximately(0, 1e-9);
    });

    it('removes DC by default but still reports the raw mean', function () {
        const f = features(sine({ amp: 1, freq: 10, fs: 1000, n: 1000, offset: 5 }));
        f.mean.should.be.approximately(5, 1e-9);
        f.rms.should.be.approximately(1 / Math.SQRT2, 1e-9);
        f.peakToPeak.should.be.approximately(2, 1e-6);
    });

    it('keeps DC when removeDc is false', function () {
        const f = features([3, 3, 3, 3], { removeDc: false });
        f.rms.should.equal(3);
        should(f.kurtosis).be.null();
    });

    it('rejects empty input', function () {
        (() => features([])).should.throw(/empty/);
    });
});

describe('lib/fft', function () {
    it('finds the amplitude and frequency of a sine (bin-centred)', function () {
        const fs = 1024, n = 1024;
        const spec = fft.spectrum(sine({ amp: 3, freq: 64, fs, n }), fs, { window: 'rectangular' });
        spec.nfft.should.equal(1024);
        spec.resolution.should.equal(1);
        const top = fft.peaks(spec, 1)[0];
        top.frequency.should.equal(64);
        top.amplitude.should.be.approximately(3, 1e-9);
    });

    it('corrects window coherent gain (hann)', function () {
        const fs = 1024, n = 1024;
        const spec = fft.spectrum(sine({ amp: 3, freq: 64, fs, n }), fs, { window: 'hann' });
        fft.peaks(spec, 1)[0].amplitude.should.be.approximately(3, 0.01);
    });

    it('zero-pads non power-of-two input', function () {
        const spec = fft.spectrum(sine({ freq: 50, fs: 1000, n: 1000 }), 1000);
        spec.nfft.should.equal(1024);
        spec.frequencies.length.should.equal(513);
        fft.peaks(spec, 1)[0].frequency.should.be.approximately(50, spec.resolution);
    });

    it('reports two components in order of amplitude', function () {
        const fs = 2048, n = 2048;
        const a = sine({ amp: 1, freq: 100, fs, n });
        const b = sine({ amp: 0.5, freq: 300, fs, n });
        const spec = fft.spectrum(a.map((v, i) => v + b[i]), fs, { window: 'rectangular' });
        fft.peaks(spec, 2).map(p => p.frequency).should.eql([100, 300]);
    });

    it('computes band RMS equal to time-domain RMS for an in-band tone', function () {
        const fs = 4096, n = 4096;
        fft.bandRms(sine({ amp: 2, freq: 100, fs, n }), fs, { fmin: 10, fmax: 1000 })
            .should.be.approximately(Math.SQRT2, 1e-9);
        fft.bandRms(sine({ amp: 2, freq: 1500, fs, n }), fs, { fmin: 10, fmax: 1000 })
            .should.be.approximately(0, 1e-9);
    });

    it('converts acceleration to velocity RMS in mm/s', function () {
        // a(t) = A sin(2 pi f t) -> v amplitude A / (2 pi f)
        const fs = 8192, n = 8192, f = 64, A = 1; // 1 g
        const expected = (A * fft.G / (2 * Math.PI * f)) / Math.SQRT2 * 1000;
        fft.velocityRmsFromAcceleration(sine({ amp: A, freq: f, fs, n }), fs, { unit: 'g' })
            .should.be.approximately(expected, 1e-6);
        fft.velocityRmsFromAcceleration(sine({ amp: A, freq: f, fs, n }), fs, { unit: 'm/s2' })
            .should.be.approximately(expected / fft.G, 1e-6);
    });

    it('validates arguments', function () {
        (() => fft.spectrum([1], 100)).should.throw(/at least 2/);
        (() => fft.spectrum([1, 2], 0)).should.throw(/sampleRate/);
        (() => fft.spectrum([1, 2], 10, { window: 'nope' })).should.throw(/window/);
        (() => fft.bandRms([1, 2, 3], 100, { fmin: 40, fmax: 10 })).should.throw(/fmin/);
        (() => fft.velocityRmsFromAcceleration([1, 2], 100, { unit: 'mph' })).should.throw(/unit/);
    });
});

describe('lib/zones', function () {
    it('classifies values with boundaries belonging to the upper zone', function () {
        const b = [1.4, 2.8, 4.5];
        zones.classify(0, b).should.equal('A');
        zones.classify(1.39, b).should.equal('A');
        zones.classify(1.4, b).should.equal('B');
        zones.classify(2.8, b).should.equal('C');
        zones.classify(4.49, b).should.equal('C');
        zones.classify(4.5, b).should.equal('D');
    });

    it('rejects bad boundaries and values', function () {
        (() => zones.classify(1, [1, 2])).should.throw(/three/);
        (() => zones.classify(1, [3, 2, 1])).should.throw(/increasing/);
        (() => zones.classify(NaN, [1, 2, 3])).should.throw(/finite/);
    });

    it('ships well-formed presets', function () {
        const ids = new Set();
        for (const p of zones.PRESETS) {
            ids.has(p.id).should.be.false(); ids.add(p.id);
            ['current', 'withdrawn', 'draft'].should.containEql(p.status);
            p.classes.length.should.be.above(0);
            for (const c of p.classes) {
                if (c.boundaries !== null) { should(zones.validateBoundaries(c.boundaries)).be.null(); }
            }
        }
    });

    it('marks presets without bundled values', function () {
        zones.getClass('iso20816-3-ed2', 'group2-rigid').should.have.property('boundaries', null);
        zones.getClass('iso10816-3-2009', 'group2-rigid').boundaries.should.eql([1.4, 2.8, 4.5]);
        should(zones.getClass('nope', 'x')).be.null();
    });
});

describe('lib/input', function () {
    it('num falls back for blank values', function () {
        num('', 5).should.equal(5);
        should(num(null, null)).equal(null);
        num(null, 5).should.equal(5);
        num('7', 5).should.equal(7);
    });

    it('rounds numbers deep inside objects and arrays', function () {
        roundDeep({ a: 1.23456, b: [2.34567, { c: 3.45678 }], d: 'x', e: null }, 2)
            .should.eql({ a: 1.23, b: [2.35, { c: 3.46 }], d: 'x', e: null });
        roundDeep({ a: 1.23456 }, null).should.eql({ a: 1.23456 });
    });

    it('accepts arrays, typed arrays and numeric strings', function () {
        toSamples([1, 2]).should.eql([1, 2]);
        toSamples(new Float32Array([1, 2])).should.eql([1, 2]);
        toSamples(['1.5', 2]).should.eql([1.5, 2]);
        toSamples([1, 2], null).should.eql([1, 2]);
    });

    it('resolves the maximum sample count setting', function () {
        resolveMaxSamples(1000).should.equal(1000);
        for (const bad of [NaN, 0, -5, 1.5, '2000', undefined]) { resolveMaxSamples(bad).should.equal(MAX_SAMPLES); }
    });

    it('limits the input length before converting', function () {
        MAX_SAMPLES.should.equal(1048576);
        (() => toSamples(new Float64Array(MAX_SAMPLES + 1))).should.throw(/limit is 1048576/);
        toSamples(new Float64Array(MAX_SAMPLES)).length.should.equal(MAX_SAMPLES);
        (() => toSamples([1, 2, 3], { maxLength: 2 })).should.throw(/input has 3 samples; the limit is 2.*vibrationMaxSamples/);
        toSamples([1, 2], { maxLength: 2 }).should.eql([1, 2]);
    });

    it('rejects bad input', function () {
        (() => toSamples(undefined)).should.throw(/missing/);
        (() => toSamples('1,2')).should.throw(/array/);
        (() => toSamples([])).should.throw(/empty/);
        (() => toSamples([1, null])).should.throw(/input\[1\]/);
    });

    it('prefers msg.sampleRate over the node setting', function () {
        resolveSampleRate({ sampleRate: 200 }, 100).should.equal(200);
        resolveSampleRate({}, '100').should.equal(100);
        (() => resolveSampleRate({}, '')).should.throw(/sample rate/);
    });
});
