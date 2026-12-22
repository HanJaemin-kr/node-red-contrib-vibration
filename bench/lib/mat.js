'use strict';

const zlib = require('node:zlib');

// Minimal reader for MATLAB v5-v7 files: real numeric matrices only, which is what vibration datasets use.

const MI_MATRIX = 14;
const MI_COMPRESSED = 15;
const READERS = {
    1: [1, 'getInt8'], 2: [1, 'getUint8'], 3: [2, 'getInt16'], 4: [2, 'getUint16'],
    5: [4, 'getInt32'], 6: [4, 'getUint32'], 7: [4, 'getFloat32'], 9: [8, 'getFloat64']
};
const FIRST_NUMERIC_CLASS = 6; // mxDOUBLE_CLASS; lower ones are cell, struct, object, char and sparse
const LAST_NUMERIC_CLASS = 13;

/** Read the element at pos: { type, data, next }. */
function element(buf, pos, padded) {
    if (pos + 8 > buf.length) { throw new RangeError('truncated .mat file'); }
    const tag = buf.readUInt32LE(pos);
    const small = tag >>> 16;
    const start = small ? pos + 4 : pos + 8;
    const size = small || buf.readUInt32LE(pos + 4);
    const end = start + size;
    if (end > buf.length) { throw new RangeError('truncated .mat file'); }
    const next = small ? pos + 8 : padded ? pos + 8 + Math.ceil(size / 8) * 8 : end;
    return { type: small ? tag & 0xffff : tag, data: buf.subarray(start, end), next };
}

function numbers({ type, data }) {
    const reader = READERS[type];
    if (!reader) { throw new RangeError('unsupported .mat data type ' + type); }
    const [size, get] = reader;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const out = new Array(Math.floor(data.byteLength / size));
    for (let i = 0; i < out.length; i++) { out[i] = view[get](i * size, true); }
    return out;
}

/**
 * Numeric variables of a .mat file.
 * @param {Buffer} buf
 * @returns {Map<string, {dims:number[], values:number[]}>} values in column order
 */
function readMat(buf) {
    if (buf.length < 128 || !buf.toString('latin1', 0, 6).startsWith('MATLAB')) {
        throw new RangeError('not a MATLAB v5-v7 .mat file');
    }
    if (buf.toString('latin1', 0, 10) === 'MATLAB 7.3') {
        throw new RangeError('MATLAB v7.3 (HDF5) files are not supported; save again with save(..., "-v7") or export CSV');
    }
    if (buf.toString('latin1', 126, 128) !== 'IM') { throw new RangeError('big-endian .mat files are not supported'); }

    const vars = new Map();
    let pos = 128;
    while (pos + 8 <= buf.length) {
        let el = element(buf, pos, false);
        pos = el.next;
        if (el.type === MI_COMPRESSED) { el = element(zlib.inflateSync(el.data), 0, false); }
        if (el.type !== MI_MATRIX || el.data.length === 0) { continue; }

        const flags = element(el.data, 0, true);
        const cls = flags.data.readUInt32LE(0) & 0xff;
        if (cls < FIRST_NUMERIC_CLASS || cls > LAST_NUMERIC_CLASS) { continue; }
        const dims = element(el.data, flags.next, true);
        const name = element(el.data, dims.next, true);
        vars.set(name.data.toString('latin1'), {
            dims: numbers(dims),
            values: numbers(element(el.data, name.next, true))
        });
    }
    return vars;
}

module.exports = { readMat };
