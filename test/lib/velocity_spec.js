'use strict';

require('should');
const { velocityRms } = require('../../lib/velocity');
const fft = require('../../lib/fft');
const { tone, add } = require('../signals');

// One vibration, 5 mm/s RMS at 100 Hz, written in each input unit.
// fs = n gives 1 Hz bins, so every tone below is bin-centred and the answer is exact.
const fs = 4096, n = 4096, f = 100, V = 5;
const w = 2 * Math.PI * f;
const vPeak = (V * Math.SQRT2) / 1000; // m/s
const PEAKS = {
    'g': (vPeak * w) / fft.G,
    'm/s2': vPeak * w,
    'mm/s': vPeak * 1000,
    'in/s': vPeak / 0.0254,
    'um': (vPeak / w) * 1e6,
    'mil': vPeak / w / 25.4e-6
};

describe('lib/velocity', function () {
    for (const unit of Object.keys(PEAKS)) {
        it('gives 5 mm/s RMS for a 100 Hz tone in ' + unit, function () {
            const r = velocityRms(tone(n, fs, f, PEAKS[unit]), fs, { unit });
            r.rms.should.be.approximately(V, 1e-9);
            r.band.should.eql([10, 1000]);
            r.warnings.should.eql([]);
        });
    }

    it('matches velocityRmsFromAcceleration for acceleration input', function () {
        const x = add(tone(n, fs, 64, 0.3), tone(n, fs, 410, 0.1));
        velocityRms(x, fs, { unit: 'g', fmin: 20, fmax: 800 }).rms
            .should.be.approximately(fft.velocityRmsFromAcceleration(x, fs, { unit: 'g', fmin: 20, fmax: 800 }), 1e-9);
    });

    it('ignores components outside the band', function () {
        const x = add(tone(n, fs, f, PEAKS['mm/s']), tone(n, fs, 1500, 10), tone(n, fs, 5, 10));
        velocityRms(x, fs, { unit: 'mm/s' }).rms.should.be.approximately(V, 1e-9);
    });

    it('defaults to g', function () {
        velocityRms(tone(n, fs, f, PEAKS.g), fs).rms.should.be.approximately(V, 1e-9);
    });

    it('cuts the band at Nyquist with a warning', function () {
        const r = velocityRms(tone(1024, 1024, f, PEAKS.um), 1024, { unit: 'um' });
        r.band.should.eql([10, 512]);
        r.warnings.should.eql(['velocity band high 1000 Hz clamped to Nyquist 512 Hz']);
        r.rms.should.be.approximately(V, 1e-9);
    });

    it('stays within a few percent when the tone is not bin-centred', function () {
        // 80 Hz at fs = n = 4000 is zero-padded to 4096 points, so the tone falls between bins.
        // Leakage is weighted by integration and differentiation, so only velocity input stays exact.
        const sr = 4000, len = 4000, f2 = 80, w2 = 2 * Math.PI * f2;
        for (const phase of [0, Math.PI / 2]) {
            velocityRms(tone(len, sr, f2, vPeak * 1000, phase), sr, { unit: 'mm/s' }).rms.should.be.approximately(V, V * 0.001);
            velocityRms(tone(len, sr, f2, (vPeak * w2) / fft.G, phase), sr, { unit: 'g' }).rms.should.be.approximately(V, V * 0.05);
            velocityRms(tone(len, sr, f2, (vPeak / w2) * 1e6, phase), sr, { unit: 'um' }).rms.should.be.approximately(V, V * 0.05);
        }
    });

    it('stays within 0.5 % with a Hann window when the record is not a whole number of cycles', function () {
        const errorOf = (freq, unit, peak, window) => {
            const errors = Array.from({ length: 8 }, (_, i) => {
                const x = tone(n, fs, freq, peak, (i * Math.PI) / 4);
                return Math.abs(velocityRms(x, fs, { unit, window }).rms - V) / V;
            });
            return Math.max(...errors);
        };
        for (const freq of [12.5, 24.6, 100.5, 700.3]) {
            const wt = 2 * Math.PI * freq;
            for (const [unit, peak] of [['g', (vPeak * wt) / fft.G], ['um', (vPeak / wt) * 1e6]]) {
                const hann = errorOf(freq, unit, peak, 'hann');
                hann.should.be.below(0.005);
                hann.should.be.below(errorOf(freq, unit, peak, 'rectangular') / 5);
            }
        }
    });

    it('gives the level of a bin-centred tone with every window', function () {
        for (const window of Object.keys(fft.WINDOWS)) {
            for (const unit of Object.keys(PEAKS)) {
                velocityRms(tone(n, fs, f, PEAKS[unit]), fs, { unit, window }).rms.should.be.approximately(V, V * 0.0005);
            }
        }
    });

    it('takes the window in velocityRmsFromAcceleration too, and rejects an unknown one', function () {
        const x = tone(n, fs, 24.6, 0.3);
        const hann = velocityRms(x, fs, { window: 'hann' }).rms;
        fft.velocityRmsFromAcceleration(x, fs, { window: 'hann' }).should.be.approximately(hann, 1e-9);
        hann.should.not.be.approximately(velocityRms(x, fs).rms, 1e-3);
        (() => velocityRms(x, fs, { window: 'toString' })).should.throw(/unknown window/);
    });

    it('rejects a record that the window takes away whole', function () {
        const rms = window => fft.bandRms([1, -1], 1024, { fmin: 1, fmax: 512, window });
        for (const window of ['hann', 'blackman']) {
            (() => rms(window)).should.throw(RangeError, { message: /window is zero at all 2 samples/ });
        }
        rms('rectangular').should.equal(1);
        rms().should.equal(1);
        rms('hamming').should.be.approximately(1, 1e-12);
        for (const window of Object.keys(fft.WINDOWS)) {
            fft.bandRms([1, -1, 1], 1024, { fmin: 1, fmax: 512, window }).should.be.above(0);
        }
    });

    it('differentiates in fft.bandRms', function () {
        // a 64 Hz tone of amplitude 1 has a derivative of amplitude 2 pi 64
        fft.bandRms(tone(n, fs, 64, 1), fs, { fmin: 20, fmax: 800, differentiate: true })
            .should.be.approximately((2 * Math.PI * 64) / Math.SQRT2, 1e-9);
        (() => fft.bandRms(tone(n, fs, 64, 1), fs, { integrate: true, differentiate: true })).should.throw(/cannot both/);
    });

    it('rejects bad input', function () {
        (() => velocityRms([1, 2, 3], 100, { unit: 'mph' })).should.throw(/unit must be one of/);
        (() => velocityRms([1, 2, 3], 100, { unit: 'toString' })).should.throw(/unit must be one of/);
        (() => velocityRms([1], 100, { unit: 'g' })).should.throw(/at least 2/);
        (() => velocityRms([1, 2, 3, 4], 20, { unit: 'g' })).should.throw(/Nyquist/);
        (() => velocityRms([1, 2, 3, 4], 0)).should.throw(/sampleRate/);
    });
});
