'use strict';

require('should');
const fft = require('../../lib/fft');
const { envelope, envelopeSpectrum, resolveBand } = require('../../lib/envelope');
const sig = require('../signals');

describe('lib/envelope', function () {
    it('warns when the band holds no FFT bins', function () {
        const r = envelope(sig.tone(1000, 1000, 100, 1), 1000, { band: [200.3, 200.4] });
        r.warnings.should.containEql('band contains no FFT bins; widen the band or use a longer record');
    });

    it('recovers the modulation frequency and depth of an AM signal', function () {
        const fs = 16384, n = 16384;
        const x = Array.from({ length: n }, (_, i) => {
            const t = i / fs;
            return (1 + 0.5 * Math.sin(2 * Math.PI * 88 * t)) * Math.sin(2 * Math.PI * 3000 * t);
        });
        const spec = envelopeSpectrum(x, fs, { band: [2500, 3500] });
        const top = fft.peaks(spec, 1)[0];
        top.frequency.should.be.approximately(88, spec.resolution);
        top.amplitude.should.be.approximately(0.5, 0.02);
        spec.band.should.eql([2500, 3500]);
        spec.warnings.should.eql([]);
    });

    it('averages segments: same line amplitude, coarser resolution', function () {
        const fs = 8192, n = 8 * fs;
        const x = Array.from({ length: n }, (_, i) => (1 + 0.5 * Math.sin(2 * Math.PI * 88 * i / fs)) * Math.sin(2 * Math.PI * 2000 * i / fs));
        const band = [1500, 2500];
        const spec = fft.averagedSpectrum(envelope(x, fs, { band }).envelope, fs, fs, { window: 'hann' });
        spec.resolution.should.equal(1);
        const top = fft.peaks(spec, 1)[0];
        top.frequency.should.be.approximately(88, 1);
        top.amplitude.should.be.approximately(0.5, 0.02);
        // Shorter than 1.5 segments: one plain spectrum.
        fft.averagedSpectrum(x.slice(0, fs), fs, fs).should.eql(fft.spectrum(x.slice(0, fs), fs));
        for (const bad of [undefined, 0, 1.5]) { (() => fft.averagedSpectrum(x, fs, bad)).should.throw(/segment length/); }
    });

    it('returns an envelope as long as the input', function () {
        const x = sig.tone(1000, 8000, 1000, 1);
        const e = envelope(x, 8000, { band: [500, 1500] });
        e.envelope.length.should.equal(1000);
        e.envelope[500].should.be.approximately(1, 0.01);
    });

    it('chooses the band of the impacts with band "auto"', function () {
        const fs = 24000, n = 24000;
        for (const resonanceHz of [3000, 7000]) {
            // A steady tone elsewhere is louder than the impacts but not impulsive.
            const x = sig.add(sig.noise(n, 0.5), sig.tone(n, fs, 1200, 2), sig.impacts(n, fs, { faultHz: 90, resonanceHz }));
            const spec = envelopeSpectrum(x, fs, { band: 'auto' });
            spec.band[0].should.be.below(resonanceHz);
            spec.band[1].should.be.above(resonanceHz);
            spec.warnings.should.eql([]);
            fft.peaks(spec, 1)[0].frequency.should.be.approximately(90, 1);
        }
    });

    it('keeps the automatic band below 10 kHz', function () {
        const fs = 48000, n = 24000;
        const x = sig.add(sig.noise(n, 0.1), sig.impacts(n, fs, { faultHz: 90, resonanceHz: 18000 }));
        envelope(x, fs, { band: 'auto' }).band[1].should.be.belowOrEqual(10000);
    });

    it('falls back to the default band when none can be chosen', function () {
        for (const [x, fs] of [[sig.noise(2000, 1), 2000], [new Array(4096).fill(1), 16384]]) {
            const e = envelope(x, fs, { band: 'auto' });
            e.band[0].should.equal(500);
            e.warnings.join().should.match(/no band could be chosen/);
        }
    });

    it('clamps the band to Nyquist with a warning', function () {
        const r = resolveBand([500, 9000], 8000);
        r.band.should.eql([500, 4000]);
        r.warnings[0].should.match(/Nyquist/);
    });

    it('rejects invalid bands', function () {
        (() => resolveBand([2000, 500], 8000)).should.throw(/lower than/);
        (() => resolveBand([-1, 500], 8000)).should.throw(/non-negative/);
        (() => resolveBand([500], 8000)).should.throw(/\[low, high\]/);
        (() => resolveBand([5000, 9000], 8000)).should.throw(/at or above Nyquist/);
    });
});
