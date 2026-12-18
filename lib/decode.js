'use strict';

const { MAX_SAMPLES } = require('./input');

/**
 * Sample types for binary waveforms: byte size and the DataView getter that reads one sample.
 * The endianness is given separately (opts.endian).
 */
const TYPES = {
    int8: { size: 1, get: 'getInt8' },
    uint8: { size: 1, get: 'getUint8' },
    int16: { size: 2, get: 'getInt16' },
    uint16: { size: 2, get: 'getUint16' },
    int32: { size: 4, get: 'getInt32' },
    uint32: { size: 4, get: 'getUint32' },
    float32: { size: 4, get: 'getFloat32' },
    float64: { size: 8, get: 'getFloat64' }
};

/**
 * Decode a binary waveform (Buffer, Uint8Array or ArrayBuffer) into an array of numbers:
 * value = raw * scale + offset.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} data
 * @param {object} [opts]
 * @param {string} [opts.type='int16'] one of the keys of TYPES
 * @param {'le'|'be'} [opts.endian='le'] byte order (ignored for 8-bit types)
 * @param {number} [opts.scale=1] multiplier, e.g. g per count
 * @param {number} [opts.offset=0] added after scaling
 * @param {number} [opts.maxLength=MAX_SAMPLES] most samples accepted, as in toSamples
 * @returns {number[]}
 */
function decode(data, opts = {}) {
    const type = opts.type || 'int16';
    // Own keys only: inherited names such as "toString" or "constructor" are not sample types.
    const t = Object.hasOwn(TYPES, type) ? TYPES[type] : null;
    if (!t) { throw new RangeError('unknown sample type: ' + type + ' (use ' + Object.keys(TYPES).join(', ') + ')'); }
    const endian = opts.endian || 'le';
    if (endian !== 'le' && endian !== 'be') { throw new RangeError('endian must be "le" or "be"'); }
    const scale = opts.scale == null ? 1 : opts.scale;
    const offset = opts.offset == null ? 0 : opts.offset;
    if (typeof scale !== 'number' || !Number.isFinite(scale)) { throw new RangeError('scale must be a finite number'); }
    if (typeof offset !== 'number' || !Number.isFinite(offset)) { throw new RangeError('offset must be a finite number'); }

    let view;
    if (data instanceof ArrayBuffer) {
        view = new DataView(data);
    } else if (data instanceof Uint8Array) {
        // A Buffer can be a slice of a larger pooled ArrayBuffer: honour byteOffset.
        view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    } else {
        throw new TypeError('input must be a Buffer, Uint8Array or ArrayBuffer');
    }
    if (view.byteLength % t.size !== 0) {
        throw new RangeError('input has ' + view.byteLength + ' bytes, not a multiple of ' + t.size + ' (' + type + ')');
    }

    const littleEndian = endian === 'le';
    const n = view.byteLength / t.size;
    const maxLength = opts.maxLength || MAX_SAMPLES;
    if (n > maxLength) {
        throw new RangeError('input has ' + n + ' samples; the limit is ' + maxLength + ' (raise it with the maxLength option, or with vibrationMaxSamples in settings.js for the nodes)');
    }
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
        const raw = view[t.get](i * t.size, littleEndian);
        out[i] = raw * scale + offset;
    }
    return out;
}

module.exports = { TYPES, decode };
