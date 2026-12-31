'use strict';

const should = require('should');
const { features } = require('../../lib/stats');
const fft = require('../../lib/fft');
const zones = require('../../lib/zones');
const { toSamples, toAxes, resolveSampleRate, roundDeep, num, MAX_SAMPLES, resolveMaxSamples, rememberTopic } = require('../../lib/input');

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

    it('reports the true amplitude of an off-bin tone at any record length', function () {
        const fs = 5120;
        // 27.5 Hz sits halfway between true bins at n=1024 (5 Hz spacing).
        for (const n of [1024, 1025]) {
            const spec = fft.spectrum(sine({ amp: 1, freq: 27.5, fs, n }), fs);
            const top = fft.peaks(spec, 1)[0];
            top.frequency.should.be.approximately(27.5, 0.1);
            top.amplitude.should.be.approximately(1, 0.05);
        }
        // Padding is unchanged, so resolution stays sampleRate / nfft.
        fft.spectrum(sine({ amp: 1, freq: 27.5, fs, n: 1024 }), fs).resolution.should.equal(fs / 1024);
        fft.spectrum(sine({ amp: 1, freq: 27.5, fs, n: 1025 }), fs).resolution.should.equal(fs / 2048);
    });

    it('ranks peaks by refined amplitude regardless of count', function () {
        const fs = 1024, n = 1024;
        const a = sine({ amp: 1, freq: 100.5, fs, n });
        const b = sine({ amp: 0.9, freq: 200, fs, n });
        const spec = fft.spectrum(a.map((v, i) => v + b[i]), fs);
        // The 100.5 Hz bin amplitude is scalloped below 0.9, its refined
        // amplitude is not, so it must lead at every count.
        fft.peaks(spec, 1)[0].frequency.should.be.approximately(100.5, 0.1);
        const two = fft.peaks(spec, 2);
        two[0].frequency.should.be.approximately(100.5, 0.1);
        two[1].frequency.should.be.approximately(200, 0.1);
    });

    it('applies minFrequency to the refined frequency and keeps peaks above it', function () {
        const fs = 1024, n = 1024;
        const a = sine({ amp: 1, freq: 100.5, fs, n });
        const b = sine({ amp: 0.9, freq: 200, fs, n });
        const spec = fft.spectrum(a.map((v, i) => v + b[i]), fs);
        const found = fft.peaks(spec, 5, { minFrequency: 101 });
        found.some(p => Math.abs(p.frequency - 200) < 0.1).should.be.true();
        found.some(p => Math.abs(p.frequency - 100.5) < 0.1).should.be.false();
    });

    it('keeps resolved rectangular-window tones at their bins', function () {
        const fs = 1024, n = 1024;
        const x = sine({ amp: 0.1, freq: 99, fs, n })
            .map((v, i) => v + sine({ amp: 1, freq: 100, fs, n })[i] + sine({ amp: 0.9, freq: 101, fs, n })[i]);
        const spec = fft.spectrum(x, fs, { window: 'rectangular' });
        const top = fft.peaks(spec, 1)[0];
        top.frequency.should.be.approximately(100, 1e-6);
        top.amplitude.should.be.approximately(1, 1e-6);
    });

    it('keeps the lower frequency first when peak amplitudes tie at the cutoff', function () {
        // Use exact bin amplitudes so FFT rounding cannot break the tie at 4 and 6 Hz.
        const spec = {
            frequencies: Array.from({ length: 17 }, (_, i) => i),
            amplitudes: [0, 0, 4, 0, 3, 0, 3, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0],
            resolution: 1, nfft: 32, window: 'rectangular'
        };
        const expected = [8, 2, 4, 6];
        for (const count of [1, 2, 3, 4]) {
            fft.peaks(spec, count).map(p => p.frequency).should.eql(expected.slice(0, count));
        }
    });

    it('does not refine a peak next to Nyquist', function () {
        const fs = 1024, n = 1024;
        const spec = fft.spectrum(sine({ amp: 1, freq: 511.5, fs, n }), fs);
        const top = fft.peaks(spec, 1)[0];
        top.frequency.should.equal(511);
        top.amplitude.should.be.approximately(spec.amplitudes[511], 1e-9);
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

    it('cuts the velocity band at Nyquist and reports the effective band', function () {
        fft.resolveVelocityBand(10, 1000, 1000).should.eql({
            band: [10, 500],
            warnings: ['velocity band high 1000 Hz clamped to Nyquist 500 Hz']
        });
        fft.resolveVelocityBand(null, null, 8192).should.eql({ band: [10, 1000], warnings: [] });
        // the default band at 1000 Hz sampling gives the same RMS as asking for 10-500 Hz
        const fs = 1000, n = 1000;
        const x = sine({ amp: 1, freq: 64, fs, n });
        fft.velocityRmsFromAcceleration(x, fs, { unit: 'g' })
            .should.be.approximately(fft.velocityRmsFromAcceleration(x, fs, { unit: 'g', fmin: 10, fmax: 500 }), 1e-12);
    });

    it('explains a velocity band whose low edge is at or above Nyquist', function () {
        (() => fft.resolveVelocityBand(10, 1000, 20)).should.throw(/10 Hz is at or above Nyquist 10 Hz/);
        (() => fft.velocityRmsFromAcceleration([1, 2, 3, 4], 20, { unit: 'g' })).should.throw(/raise the sample rate/);
        (() => fft.bandRms([1, 2, 3, 4], 20, { fmin: 10 })).should.throw(/Nyquist/);
        (() => fft.resolveVelocityBand(40, 10, 1000)).should.throw(/lower than fmax/);
        (() => fft.resolveVelocityBand(-1, 10, 1000)).should.throw(/non-negative/);
        (() => fft.resolveVelocityBand(10, 1000, 0)).should.throw(/sampleRate/);
    });

    it('rejects a sample rate that is not finite', function () {
        // An infinite rate used to put every bin above the band and quietly give 0 mm/s.
        const x = sine({ amp: 1, freq: 64, fs: 1024, n: 1024 });
        for (const sr of [Infinity, -Infinity, NaN]) {
            (() => fft.resolveVelocityBand(10, 1000, sr)).should.throw(/sampleRate must be a finite positive number/);
        }
        (() => fft.velocityRmsFromAcceleration(x, Infinity, { unit: 'g' })).should.throw(/finite positive/);
    });

    it('validates arguments', function () {
        (() => fft.spectrum([1], 100)).should.throw(/at least 2/);
        (() => fft.spectrum([1, 2], 0)).should.throw(/sampleRate/);
        (() => fft.spectrum([1, 2], 10, { window: 'nope' })).should.throw(/window/);
        (() => fft.bandRms([1, 2, 3], 100, { fmin: 40, fmax: 10 })).should.throw(/fmin/);
        (() => fft.velocityRmsFromAcceleration([1, 2], 100, { unit: 'mph' })).should.throw(/unit/);
    });

    it('computes the RMS of each band from one spectrum', function () {
        const fs = 4096, n = 4096;
        const a = sine({ amp: 2, freq: 100, fs, n });
        const b = sine({ amp: 1, freq: 1000, fs, n });
        const bands = fft.bandsRms(a.map((v, i) => v + b[i]), fs, [
            { name: 'low', fromHz: 50, toHz: 200 },
            { name: 'high', fromHz: 500, toHz: 1500 },
            { name: 'all', fromHz: 0, toHz: 2048 },
            { name: 'empty', fromHz: 300, toHz: 400 }
        ]);
        bands.map(x => x.name).should.eql(['low', 'high', 'all', 'empty']);
        bands[0].should.containEql({ fromHz: 50, toHz: 200 });
        bands[0].rms.should.be.approximately(Math.SQRT2, 1e-9);
        bands[1].rms.should.be.approximately(1 / Math.SQRT2, 1e-9);
        bands[2].rms.should.be.approximately(Math.sqrt(2 + 0.5), 1e-9);
        bands[3].rms.should.be.approximately(0, 1e-9);
    });

    it('matches bandRms and cuts bands at Nyquist', function () {
        const fs = 1000, n = 1000;
        const x = sine({ amp: 1, freq: 120, fs, n }).map((v, i) => v + 0.3 * Math.sin(i));
        const [band, above, past] = fft.bandsRms(x, fs, [
            { fromHz: 100, toHz: 300 },
            { fromHz: 600, toHz: 900 },
            { fromHz: 100, toHz: 5000 }
        ]);
        band.name.should.equal('band1');
        band.rms.should.be.approximately(fft.bandRms(x, fs, { fmin: 100, fmax: 300 }), 1e-12);
        above.rms.should.equal(0);
        past.rms.should.be.approximately(fft.bandRms(x, fs, { fmin: 100 }), 1e-12);
        past.toHz.should.equal(5000);
    });

    it('converts bands in orders of the running speed', function () {
        const fs = 4096, n = 4096; // shaft 25 Hz (1500 rpm), 1X amplitude 1, 2X amplitude 0.5
        const x = sine({ amp: 1, freq: 25, fs, n }).map((v, i) => v + 0.5 * Math.sin((2 * Math.PI * 50 * i) / fs));
        const [x1, x2] = fft.bandsRms(x, fs, [
            { name: '1X', fromOrder: 0.5, toOrder: 1.5 },
            { name: '2X', fromOrder: 1.5, toOrder: 3 }
        ], { shaftHz: 25 });
        x1.should.containEql({ name: '1X', fromOrder: 0.5, toOrder: 1.5, fromHz: 12.5, toHz: 37.5 });
        x1.rms.should.be.approximately(1 / Math.SQRT2, 1e-9);
        x2.rms.should.be.approximately(0.5 / Math.SQRT2, 1e-9);
        (() => fft.bandsRms(x, fs, [{ name: '1X', fromOrder: 0.5, toOrder: 1.5 }])).should.throw(/1X.*msg\.rpm/);
    });

    it('validates bands', function () {
        should(fft.validateBands([])).be.null();
        should(fft.validateBands([{ name: 'a', fromHz: 0, toHz: 10 }, { fromOrder: 1, toOrder: 2 }])).be.null();
        fft.validateBands('x').should.match(/array/);
        fft.validateBands([null]).should.match(/band 1 must be an object/);
        fft.validateBands([{ fromHz: 10 }]).should.match(/band 1: fromHz and toHz must be finite/);
        fft.validateBands([{ fromHz: 0, toHz: 10 }, { fromHz: 20, toHz: 10 }]).should.match(/band 2: fromHz must be lower/);
        fft.validateBands([{ fromHz: -1, toHz: 10 }]).should.match(/negative/);
        fft.validateBands([{ fromOrder: 2, toOrder: 1 }]).should.match(/fromOrder must be lower/);
        const band = { fromHz: 0, toHz: 10 };
        should(fft.validateBands(new Array(fft.MAX_BANDS).fill(band))).be.null();
        fft.validateBands(new Array(fft.MAX_BANDS + 1).fill(band)).should.match(/at most 64 bands/);
        (() => fft.bandsRms([1, 2, 3], 100, [{ fromHz: 5, toHz: 1 }])).should.throw(/fromHz must be lower/);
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

    it('converts a baseline and ratios into boundaries', function () {
        zones.baselineBoundaries(2, [1.25, 1.5, 2]).should.eql([2.5, 3, 4]);
        zones.baselineBoundaries(2).should.eql([2.5, 3, 4]);
        zones.DEFAULT_BASELINE_RATIOS.should.eql([1.25, 1.5, 2]);
        const b = zones.baselineBoundaries(1.2, [1.5, 2, 3]);
        zones.classify(1.79, b).should.equal('A');
        zones.classify(1.8, b).should.equal('B');
        zones.classify(2.4, b).should.equal('C');
        zones.classify(3.6, b).should.equal('D');
    });

    it('rejects bad baselines and ratios', function () {
        (() => zones.baselineBoundaries(0)).should.throw(/baseline must be a positive/);
        (() => zones.baselineBoundaries(NaN)).should.throw(/baseline/);
        (() => zones.baselineBoundaries(1, [1, 2])).should.throw(/three/);
        (() => zones.baselineBoundaries(1, [2, 1.5, 3])).should.throw(/increasing/);
        (() => zones.baselineBoundaries(1, [0, 1, 2])).should.throw(/positive/);
        should(zones.validateBaseline(1, [1.5, 2, 3])).be.null();
    });

    describe('classifyWithHysteresis', function () {
        // Preset, zero A/B, baseline-relative (2 x [1.25, 1.5, 2]) and small custom boundaries.
        const BOUNDARIES = [[1.4, 2.8, 4.5], [0, 1, 2], [2.5, 3, 4], [0.1, 0.2, 0.3]];
        const MARGINS = [0.01, 0.05, 0.2, 0.5, 0.9];
        const UNKNOWN = [undefined, null, '', 'E', 'a', 0, 2];
        const zoneIndex = z => zones.ZONES.indexOf(z);

        // Values on, just around and between every boundary and every threshold boundary * (1 - margin).
        function valuesAround(b, margin) {
            const out = [-1, 0, b[2] * 2];
            for (const x of [...b, ...b.map(v => v * (1 - margin))]) {
                const eps = 1e-9 * Math.max(1, x);
                out.push(x, x - eps, x + eps, x / 2);
            }
            for (let i = 0; i <= 60; i++) { out.push((b[2] * 1.2 * i) / 60); }
            return out;
        }

        function eachCase(margins, previous, fn) {
            for (const b of BOUNDARIES) {
                for (const m of margins) {
                    for (const prev of previous) {
                        for (const v of valuesAround(b, m)) { fn(v, b, prev, m); }
                    }
                }
            }
        }

        function run(values, b, margin) {
            let prev;
            return values.map(v => (prev = zones.classifyWithHysteresis(v, b, prev, margin)));
        }

        it('equals classify with margin 0, whatever the previous zone', function () {
            eachCase([0, ...MARGINS], [...zones.ZONES, ...UNKNOWN], (v, b, prev) => {
                zones.classifyWithHysteresis(v, b, prev, 0).should.equal(zones.classify(v, b), `v=${v} b=${b} prev=${prev}`);
            });
        });

        it('equals classify when the previous zone is unknown', function () {
            eachCase(MARGINS, UNKNOWN, (v, b, prev, m) => {
                zones.classifyWithHysteresis(v, b, prev, m).should.equal(zones.classify(v, b), `v=${v} b=${b} prev=${prev} m=${m}`);
            });
        });

        it('moves to a worse or equal zone at once', function () {
            eachCase(MARGINS, zones.ZONES, (v, b, prev, m) => {
                const zone = zones.classify(v, b);
                if (zoneIndex(zone) >= zoneIndex(prev)) {
                    zones.classifyWithHysteresis(v, b, prev, m).should.equal(zone, `v=${v} b=${b} prev=${prev} m=${m}`);
                }
            });
        });

        it('stays between the classify zone and the previous zone', function () {
            eachCase(MARGINS, zones.ZONES, (v, b, prev, m) => {
                const lo = zoneIndex(zones.classify(v, b));
                const got = zoneIndex(zones.classifyWithHysteresis(v, b, prev, m));
                got.should.be.within(lo, Math.max(lo, zoneIndex(prev)), `v=${v} b=${b} prev=${prev} m=${m}`);
            });
        });

        it('leaves a zone toward a better one only below its lower boundary * (1 - margin)', function () {
            eachCase(MARGINS, zones.ZONES, (v, b, prev, m) => {
                const lo = zoneIndex(zones.classify(v, b));
                const got = zoneIndex(zones.classifyWithHysteresis(v, b, prev, m));
                for (let j = lo + 1; j <= zoneIndex(prev); j++) {
                    (got < j).should.equal(v < b[j - 1] * (1 - m), `v=${v} b=${b} prev=${prev} m=${m} zone ${zones.ZONES[j]}`);
                }
            });
        });

        it('holds zone C while a value oscillates just below the B/C boundary', function () {
            const b = [1.4, 2.8, 4.5]; // B/C threshold with 5 %: 2.66
            run([2.0, 2.9, 2.79, 2.81, 2.7, 2.85, 2.67, 2.66, 2.79], b, 0.05)
                .should.eql(['B', 'C', 'C', 'C', 'C', 'C', 'C', 'C', 'C']);
            run([2.0, 2.9, 2.79, 2.65, 2.79, 2.81], b, 0.05).should.eql(['B', 'C', 'C', 'B', 'B', 'C']);
            run([2.79, 2.81, 2.79, 2.81], b, 0).should.eql(['B', 'C', 'B', 'C']);
        });

        it('drops several zones at once when the value is far enough below', function () {
            const b = [1.4, 2.8, 4.5];
            zones.classifyWithHysteresis(0.5, b, 'D', 0.05).should.equal('A');
            zones.classifyWithHysteresis(2.0, b, 'D', 0.05).should.equal('B');
            zones.classifyWithHysteresis(2.7, b, 'D', 0.05).should.equal('C');
            zones.classifyWithHysteresis(4.3, b, 'D', 0.05).should.equal('D');
        });

        it('rejects bad margins, values and boundaries', function () {
            for (const bad of [NaN, Infinity, -Infinity, -0.01, 1, 1.5, '0.05', null, undefined]) {
                (() => zones.classifyWithHysteresis(2, [1, 2, 3], 'C', bad)).should.throw(RangeError, { message: /margin/ });
                zones.validateHysteresis(bad).should.match(/margin must be/);
            }
            for (const ok of [0, 0.05, 0.999]) { should(zones.validateHysteresis(ok)).be.null(); }
            (() => zones.classifyWithHysteresis(NaN, [1, 2, 3], 'C', 0.05)).should.throw(TypeError, { message: /finite/ });
            (() => zones.classifyWithHysteresis(1, [3, 2, 1], 'C', 0.05)).should.throw(RangeError, { message: /increasing/ });
        });
    });
});

describe('lib/input', function () {
    it('rememberTopic keeps at most max topics and forgets the least recently seen', function () {
        const m = new Map();
        rememberTopic(m, 'a', 1, 2);
        rememberTopic(m, 'b', 2, 2);
        rememberTopic(m, 'a', 3, 2); // a is now the most recent
        rememberTopic(m, 'c', 4, 2);
        [...m.entries()].should.eql([['a', 3], ['c', 4]]);
    });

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

    it('reads the axes of an object with x, y or z', function () {
        toAxes({ x: [1, 2], z: new Float32Array([3]), ts: 5 }).should.eql({ x: [1, 2], z: [3] });
        for (const other of [null, 5, 'x', [1, 2], new Float32Array(2), Buffer.from([1]), {}, { a: [1] }]) {
            (toAxes(other) === null).should.be.true();
        }
        (() => toAxes({ x: [1], y: [1, 'a'] })).should.throw(/^y: input\[1\] is not a finite number/);
        (() => toAxes({ x: 1, y: 2 })).should.throw(/^x: input must be an array/);
        (() => toAxes({ x: [1], y: [1, 2, 3] }, { maxLength: 2 })).should.throw(/^y: .*limit is 2/);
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
