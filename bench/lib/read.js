'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readMat } = require('./mat');

function matches(name, pattern) {
    const star = pattern.indexOf('*');
    if (star < 0) { return name === pattern; }
    const head = pattern.slice(0, star), tail = pattern.slice(star + 1);
    return name.length >= head.length + tail.length && name.startsWith(head) && name.endsWith(tail);
}

/** Pick one entry by exact name or a pattern with one "*"; explain the choices when it is not unique. */
function pick(names, wanted, what) {
    const found = wanted == null ? names : names.filter(n => matches(n, String(wanted)));
    if (found.length === 1) { return found[0]; }
    throw new RangeError((found.length ? 'more than one ' + what + ' fits' : 'no ' + what + ' fits') +
        (wanted == null ? '' : ' "' + wanted + '"') + '; choose one with "column": ' + names.join(', '));
}

function fromMat(buf, column) {
    const vars = readMat(buf);
    const vectors = [...vars].filter(([, v]) => v.values.length > 1);
    const name = pick(vectors.map(([n]) => n), column, 'variable');
    const { complex, dims, values } = vars.get(name);
    if (complex) { throw new RangeError('"' + name + '" contains complex samples; only real vectors are supported'); }
    if (dims.filter(d => d !== 1).length > 1) {
        throw new RangeError('"' + name + '" is a ' + dims.join('x') + ' matrix; only vectors are supported');
    }
    const bad = values.findIndex(v => !Number.isFinite(v));
    if (bad >= 0) { throw new RangeError('"' + name + '" sample ' + (bad + 1) + ' is not a finite number'); }
    return values;
}

function splitter(line) {
    for (const sep of [',', ';', '\t']) {
        if (line.includes(sep)) { return l => l.split(sep).map(s => s.trim()); }
    }
    return l => l.trim().split(/\s+/);
}

const isNumber = s => s !== '' && Number.isFinite(Number(s));

/** Text with one sample per line. Lines before the first all-numeric one are headers; the last of them names the columns. */
function fromText(text, column, columnIndex) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    const used = lines.findIndex(l => l.trim() !== '' && splitter(l)(l).every(isNumber));
    if (used < 0) { throw new RangeError('no numeric rows found'); }
    const split = splitter(lines[used]);
    const width = split(lines[used]).length;
    const header = used > 0 ? split(lines[used - 1]).map(s => s.replace(/^"(.*)"$/, '$1')) : [];
    const names = header.length === width ? header : Array.from({ length: width }, (_, i) => String(i + 1));

    let index = 0;
    const named = names.indexOf(String(column));
    if (columnIndex != null) {
        if (column != null) { throw new RangeError('choose one of column or columnIndex'); }
        if ((typeof columnIndex !== 'number' && typeof columnIndex !== 'string') ||
            !/^[1-9]\d*$/.test(String(columnIndex)) || Number(columnIndex) > width) {
            throw new RangeError('column index must be an integer from 1 to ' + width);
        }
        index = Number(columnIndex) - 1;
    } else if (named >= 0 && named === names.lastIndexOf(String(column))) {
        index = named;
    } else if (/^[1-9]\d*$/.test(String(column)) && Number(column) <= width) {
        index = Number(column) - 1;
    } else if (named >= 0) {
        throw new RangeError('more than one column fits "' + column + '"; choose a column number (starting at 1) with --column-index (columnIndex in a manifest)');
    } else if (column != null || width > 1) {
        index = names.indexOf(pick(names, column, 'column'));
    }

    const out = [];
    for (let i = used; i < lines.length; i++) {
        if (lines[i].trim() === '') { continue; }
        const cell = split(lines[i])[index];
        if (cell === undefined || !isNumber(cell)) { throw new RangeError('line ' + (i + 1) + ': not a number in column ' + names[index]); }
        out.push(Number(cell));
    }
    return out;
}

/**
 * Read one waveform from a .mat file or a text file (.csv, .txt, any other extension).
 * @param {string} file
 * @param {string|number} [column] CSV column name or number (from 1), or .mat variable; may contain one "*"
 * @param {string|number} [columnIndex] Explicit one-based text-file column index, instead of column
 */
function readSignal(file, column, columnIndex) {
    const buf = fs.readFileSync(file);
    if (path.extname(file).toLowerCase() === '.mat') {
        if (columnIndex != null) { throw new RangeError('column index is only supported for text files'); }
        return fromMat(buf, column);
    }
    return fromText(buf.toString('utf8'), column, columnIndex);
}

module.exports = { readSignal, fromMat, fromText };
