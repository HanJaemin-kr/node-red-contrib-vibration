'use strict';

require('should');
const fft = require('../../lib/fft');
const { indicator, shaftIndicators, background, ratioAt, RATIO_CAP } = require('../../lib/indicators');
const sig = require('../signals');

function shouldBeNull(v) { (v === null).should.be.true(); }


describe('lib/indicators', function () {
    it('ratioAt is 0 for a line with no energy and capped only for amp > 0 over a zero background', function () {
        const fs = 1024, n = 1024;
        ratioAt(fft.spectrum(new Array(n).fill(0), fs), 100).ratio.should.equal(0);
        const spec = fft.spectrum(sig.tone(n, fs, 100.5, 1), fs);
        spec.amplitudes.forEach((a, k) => { if (Math.abs(k * spec.resolution - 100.5) > 3) { spec.amplitudes[k] = 0; } });
        const r = ratioAt(spec, 100.5);
        r.amp.should.be.above(0);
        r.ratio.should.equal(RATIO_CAP);
    });

    it('counts harmonics that stand out from the background', function () {
        const fs = 8192, n = 8192;
        const x = sig.add(sig.tone(n, fs, 90, 1), sig.tone(n, fs, 180, 0.6), sig.tone(n, fs, 270, 0.4), sig.noise(n, 0.01, 9));
        const spec = fft.spectrum(x, fs);
        const ind = indicator(spec, 90);
        ind.harmonics.should.equal(3);
        ind.ratio.should.be.above(3);
        ind.truncated.should.equal(false);
    });

    it('returns null when the frequency is too low for the resolution', function () {
        const spec = fft.spectrum(sig.noise(256, 1, 2), 1024); // 4 Hz bins
        shouldBeNull(indicator(spec, 10));
    });

    it('marks harmonics cut by the top of the spectrum', function () {
        const fs = 1024, n = 1024;
        const spec = fft.spectrum(sig.add(sig.tone(n, fs, 200, 1), sig.tone(n, fs, 400, 1), sig.noise(n, 0.01, 4)), fs);
        const ind = indicator(spec, 200);
        ind.harmonics.should.equal(2);
        ind.truncated.should.equal(true);
    });

    it('converts 1X/2X acceleration to mm/s RMS', function () {
        const fs = 4096, n = 4096;
        const x = sig.add(sig.tone(n, fs, 25, sig.accelForVelocity(5, 25)), sig.tone(n, fs, 50, sig.accelForVelocity(2, 50)));
        const s = shaftIndicators(fft.spectrum(x, fs), 25, 'g');
        s.x1.should.be.approximately(5, 0.1);
        s.x2.should.be.approximately(2, 0.1);
        s.x2_x1.should.be.approximately(0.4, 0.02);
    });

    it('reports the same 1X level for an off-bin tone at any record length', function () {
        const fs = 5120, f = 27.5; // halfway between true bins at n=1024 (5 Hz bins)
        for (const n of [1024, 1025]) {
            const x = sig.tone(n, fs, f, sig.accelForVelocity(5, f));
            const s = shaftIndicators(fft.spectrum(x, fs), f, 'g');
            s.x1.should.be.approximately(5, 0.25);
        }
    });

    it('does not refine a flank bin when a tone sits beside the 1X range', function () {
        const fs = 1024, n = 1024, shaft = 1500 / 60;
        // The strongest bin in the search range is on the side of these
        // peaks, not a local maximum, so the level stays at the bin value.
        const above = sig.tone(n, fs, 28.5, sig.accelForVelocity(5, 28.5));
        shaftIndicators(fft.spectrum(above, fs), shaft, 'g').x1.should.be.approximately(0.97, 0.05);
        const below = sig.tone(n, fs, 21.5, sig.accelForVelocity(5, 21.5));
        shaftIndicators(fft.spectrum(below, fs), shaft, 'g').x1.should.be.approximately(0.73, 0.05);
    });

    it('keeps the target frequency when refinement is skipped', function () {
        const fs = 1024, n = 1024;
        // Rectangular window: refinement is skipped, so the level converts
        // at the 25 Hz shaft target, as on main.
        const tone26 = sig.tone(n, fs, 26, sig.accelForVelocity(5, 26));
        shaftIndicators(fft.spectrum(tone26, fs, { window: 'rectangular' }), 25, 'g').x1
            .should.be.approximately(5.2, 0.01);
        const tone104 = sig.tone(n, fs, 10.4, 1);
        shaftIndicators(fft.spectrum(tone104, fs, { window: 'rectangular' }), 12, 'g').x1
            .should.be.approximately(70.6619, 0.01);
    });

    it('keeps the bin level for a shaft tone next to DC', function () {
        const fs = 1024, n = 1024, f = 1.1, w = 2 * Math.PI * f;
        // Displacement tone calibrated to 5 mm/s RMS at 1.1 Hz.
        const x = sig.tone(n, fs, f, 7071.0679 / w);
        const s = shaftIndicators(fft.spectrum(x, fs), f, 'um');
        s.x1.should.be.approximately(5.0606, 0.05);
    });

    describe('input units', function () {
        const fs = 4096, n = 4096, f = 25, w = 2 * Math.PI * f;
        const G = 9.80665;
        const vPeak = 5 * Math.SQRT2; // mm/s
        const peaks = {
            'g': vPeak / 1000 * w / G,
            'm/s2': vPeak / 1000 * w,
            'mm/s': vPeak,
            'in/s': vPeak / 25.4,
            'um': vPeak / 1000 / w * 1e6,
            'mil': vPeak / 1000 / w * 1e6 / 25.4
        };
        Object.keys(peaks).forEach(unit => {
            it('reports 5 mm/s RMS for ' + unit, function () {
                const s = shaftIndicators(fft.spectrum(sig.tone(n, fs, f, peaks[unit]), fs), f, unit);
                s.x1.should.be.approximately(5, 0.1);
            });
        });
        it('lists the supported units in the error', function () {
            (() => shaftIndicators(fft.spectrum(sig.tone(n, fs, f, 1), fs), f, 'mph'))
                .should.throw(/"g", "m\/s2", "mm\/s", "in\/s", "um" or "mil"/);
        });
    });

    it('uses the median as background', function () {
        const spec = { resolution: 1, frequencies: [], amplitudes: [] };
        for (let k = 0; k <= 200; k++) { spec.frequencies.push(k); spec.amplitudes.push(k === 100 ? 50 : 1); }
        background(spec, 100).should.equal(1);
    });
});
