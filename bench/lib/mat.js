'use strict';

const zlib = require('node:zlib');

// Minimal reader for MATLAB v5-v7 files: real numeric matrices, also as fields of a struct, which is what vibration datasets use.

const MI_MATRIX = 14;
const MI_COMPRESSED = 15;
const READERS = {
    1: [1, 'getInt8'], 2: [1, 'getUint8'], 3: [2, 'getInt16'], 4: [2, 'getUint16'],
    5: [4, 'getInt32'], 6: [4, 'getUint32'], 7: [4, 'getFloat32'], 9: [8, 'getFloat64']
};
const STRUCT_CLASS = 2;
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

/** Add the numeric matrix in data to vars; a single struct adds its fields as "name.field". */
function addMatrix(vars, data, field) {
    const flags = element(data, 0, true);
    const attributes = flags.data.readUInt32LE(0);
    const cls = attributes & 0xff;
    const dims = element(data, flags.next, true);
    const ownName = element(data, dims.next, true);
    const name = field || ownName.data.toString('latin1');

    if (cls >= FIRST_NUMERIC_CLASS && cls <= LAST_NUMERIC_CLASS) {
        vars.set(name, { complex: Boolean(attributes & 0x0800), dims: numbers(dims), values: numbers(element(data, ownName.next, true)) });
    } else if (cls === STRUCT_CLASS && numbers(dims).every(d => d === 1)) {
        const width = element(data, ownName.next, true);
        const names = element(data, width.next, true);
        const size = numbers(width)[0];
        let pos = names.next;
        for (let i = 0; i + size <= names.data.length; i += size) {
            const value = element(data, pos, true);
            pos = value.next;
            if (value.data.length === 0) { continue; }
            addMatrix(vars, value.data, name + '.' + names.data.toString('latin1', i, i + size).split('\0')[0]);
        }
    }
}

/**
 * Numeric variables of a .mat file, including struct fields as "variable.field".
 * @param {Buffer} buf
 * @returns {Map<string, {complex:boolean, dims:number[], values:number[]}>} values in column order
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
        if (el.type === MI_MATRIX && el.data.length > 0) { addMatrix(vars, el.data); }
    }
    return vars;
}

module.exports = { readMat };
