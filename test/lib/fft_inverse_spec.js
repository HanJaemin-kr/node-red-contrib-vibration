'use strict';

require('should');
const fft = require('../../lib/fft');
const sig = require('../signals');

describe('lib/fft inverse and interpolation', function () {
    it('round-trips FFT -> IFFT', function () {
        const x = sig.noise(256, 1, 7);
        const re = Float64Array.from(x), im = new Float64Array(256);
        fft.fftInPlace(re, im);
        fft.ifftInPlace(re, im);
        for (let i = 0; i < 256; i++) {
            re[i].should.be.approximately(x[i], 1e-9);
            im[i].should.be.approximately(0, 1e-9);
        }
    });

    it('interpolates a peak between bins', function () {
        const fs = 1024, n = 1024;
        const spec = fft.spectrum(sig.tone(n, fs, 100.3, 1), fs);
        const p = fft.interpolatePeak(spec, 100);
        p.frequency.should.be.approximately(100.3, 0.05);
    });
});
