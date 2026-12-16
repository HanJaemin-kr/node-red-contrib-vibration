'use strict';

require('should');
const { decode } = require('../../lib/decode');
const { features } = require('../../lib/stats');
const sig = require('../signals');

describe('lib/decode', function () {
    it('decodes int16 little-endian by default', function () {
        const b = Buffer.alloc(6);
        b.writeInt16LE(1, 0);
        b.writeInt16LE(-2, 2);
        b.writeInt16LE(32767, 4);
        decode(b).should.eql([1, -2, 32767]);
    });

    it('decodes int16 big-endian', function () {
        const b = Buffer.from([0x01, 0x00, 0xff, 0xfe]);
        decode(b, { type: 'int16', endian: 'be' }).should.eql([256, -2]);
        decode(b, { type: 'int16', endian: 'le' }).should.eql([1, -257]);
    });

    it('decodes each type in both byte orders', function () {
        const cases = [
            ['uint16', 2, 'writeUInt16', 65535],
            ['int32', 4, 'writeInt32', -123456],
            ['uint32', 4, 'writeUInt32', 4000000000],
            ['float32', 4, 'writeFloat', 0.5],
            ['float64', 8, 'writeDouble', -1.25e-3]
        ];
        for (const [type, size, write, value] of cases) {
            for (const endian of ['le', 'be']) {
                const b = Buffer.alloc(size);
                b[write + endian.toUpperCase()](value, 0);
                decode(b, { type, endian }).should.eql([value]);
            }
        }
        decode(Buffer.from([0x80, 0x7f]), { type: 'int8' }).should.eql([-128, 127]);
        decode(Buffer.from([0x80, 0x7f]), { type: 'uint8' }).should.eql([128, 127]);
    });

    it('applies scale and offset', function () {
        const b = Buffer.alloc(4);
        b.writeInt16LE(1000, 0);
        b.writeInt16LE(-1000, 2);
        decode(b, { scale: 0.001, offset: 0.5 }).should.eql([1000 * 0.001 + 0.5, -1000 * 0.001 + 0.5]);
    });

    it('accepts an ArrayBuffer and a Buffer that is a slice of a larger buffer', function () {
        const big = Buffer.alloc(10);
        big.writeInt16LE(7, 4);
        big.writeInt16LE(-7, 6);
        decode(big.subarray(4, 8)).should.eql([7, -7]);
        const ab = new ArrayBuffer(4);
        new DataView(ab).setFloat32(0, 2.5, true);
        decode(ab, { type: 'float32' }).should.eql([2.5]);
    });

    it('recovers the RMS of a tone stored as scaled int16 counts', function () {
        const fs = 4096, n = 4096, amp = 0.8, gPerCount = 1 / 8192;
        const x = sig.tone(n, fs, 100, amp);
        const b = Buffer.alloc(n * 2);
        for (let i = 0; i < n; i++) { b.writeInt16LE(Math.round(x[i] / gPerCount), i * 2); }
        const y = decode(b, { scale: gPerCount });
        features(y).rms.should.be.approximately(amp / Math.SQRT2, 1e-3);
    });

    it('rejects inherited property names as sample types', function () {
        for (const type of ['toString', 'constructor', 'hasOwnProperty', 'valueOf', '__proto__']) {
            (() => decode(Buffer.alloc(4), { type })).should.throw(/unknown sample type/);
        }
    });

    it('rejects bad input', function () {
        (() => decode([1, 2, 3])).should.throw(TypeError);
        (() => decode(Buffer.alloc(3), { type: 'int16' })).should.throw(/not a multiple of 2/);
        (() => decode(Buffer.alloc(4), { type: 'int24' })).should.throw(/unknown sample type/);
        (() => decode(Buffer.alloc(4), { endian: 'middle' })).should.throw(/endian/);
        (() => decode(Buffer.alloc(4), { scale: NaN })).should.throw(/scale/);
    });
});
