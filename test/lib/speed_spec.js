'use strict';

require('should');
const fft = require('../../lib/fft');
const { estimateShaftHz } = require('../../lib/speed');
const sig = require('../signals');

describe('lib/speed', function () {
    it('estimates the 1X frequency near nominal', function () {
        const fs = 4096, n = 4096;
        const x = sig.add(sig.tone(n, fs, 24.7, 0.05), sig.noise(n, 0.001, 3));
        const spec = fft.spectrum(x, fs);
        const s = estimateShaftHz(spec, 25);
        s.source.should.equal('estimated');
        s.hz.should.be.approximately(24.7, 0.1);
    });

    it('falls back to nominal without a clear peak', function () {
        const fs = 4096, n = 4096;
        const spec = fft.spectrum(sig.noise(n, 0.01, 5), fs);
        estimateShaftHz(spec, 25).should.eql({ hz: 25, source: 'nominal' });
    });

    it('falls back to nominal when the tone lies outside a tight tolerance', function () {
        const fs = 4096, n = 4096;
        const x = sig.add(sig.tone(n, fs, 24.0, 0.05), sig.noise(n, 0.001, 3));
        estimateShaftHz(fft.spectrum(x, fs), 25, { tolerance: 0.01 }).should.eql({ hz: 25, source: 'nominal' });
    });
});
