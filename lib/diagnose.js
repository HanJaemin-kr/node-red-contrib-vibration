'use strict';

const { spectrum, averagedSpectrum, peaks } = require('./fft');
const { envelope, DEFAULT_BAND } = require('./envelope');
const { NAMES, faultOrders } = require('./bearing');
const { UNITS, indicator, maxIn, ratioAt, searchHalfWidth, shaftIndicators } = require('./indicators');
const { estimateShaftHz } = require('./speed');
const { eachAxis } = require('./input');

const FAULTS = { BPFO: 'outer-race', BPFI: 'inner-race', BSF: 'ball', FTF: 'cage' };

// The envelope spectrum behind ratios and findings, and the spectrum the speed is estimated from, are averaged over
// segments of this many shaft revolutions. In one long spectrum the noise floor drops with record length, until faint
// unrelated lines pass the background ratio threshold. Reported amplitudes do come from the whole record.
const SEGMENT_REVOLUTIONS = 30;

function segmentLength(shaftHz, sampleRate) {
    return Math.max(2, Math.round((SEGMENT_REVOLUTIONS / shaftHz) * sampleRate));
}

// Two half-overlapping blocks for a record of 30 to 45 revolutions, which one spectrum covers otherwise. That spectrum scatters so
// much that weak lines of a healthy bearing pass the background ratio threshold, but the average misses some weak race faults.
// Up to two samples are left out, since blocks that do not fit exactly would be three.
function shortBlocks(samples, length) {
    const third = Math.floor(samples.length / 3);
    const short = third > 0 && samples.length >= length && samples.length < 1.5 * length;
    return short ? { samples: samples.slice(0, 3 * third), length: 2 * third } : { samples, length };
}

function fmt(v) { return Math.round(v * 10) / 10; }

function bySeverity(a, b) { return a.confidence === b.confidence ? 0 : a.confidence === 'high' ? -1 : 1; }

/**
 * Rule-based findings from bearing and shaft indicators, high confidence first.
 * Reasons for withholding a finding are added to opts.warnings when given.
 */
function findings(result, envSpec, opts = {}) {
    const threshold = opts.threshold == null ? 3 : opts.threshold;
    const shaftMin = opts.shaftMin == null ? 2.8 : opts.shaftMin;
    const out = [];

    for (const name of opts.bearingFindings === false ? [] : NAMES) {
        let ind = result.bearing && result.bearing[name];
        if (!ind) { continue; }
        let step = 1;
        if (name === 'BSF') {
            // A ball defect strikes both races in each turn, so its lines may be the even multiples only.
            // For some bearings 2x BSF falls on a race frequency, where a race defect would look the same.
            const even = indicator(envSpec, 2 * ind.freq, { threshold });
            const onRace = ['BPFO', 'BPFI'].some(race => result.bearing[race] &&
                Math.abs(result.bearing[race].freq - 2 * ind.freq) <= searchHalfWidth(envSpec, 2 * ind.freq));
            if (even && !onRace && even.harmonics > ind.harmonics) { ind = even; step = 2; }
        }
        // A lone line above threshold is common in noise: require its double as well.
        if (ind.harmonics < 2) { continue; }
        // Shaft harmonics are common in envelope spectra. A defect frequency on top of one proves nothing.
        // Compare within 1 %, not the search window: that is wide in short records and would withhold real race defects.
        const turns = Math.round(ind.freq / result.speed.hz);
        if (turns >= 1 && Math.abs(ind.freq - turns * result.speed.hz) <= 0.01 * ind.freq) {
            if (opts.warnings) {
                opts.warnings.push((step === 2 ? '2x ' : '') + name + ' coincides with ' + turns + 'X shaft speed for this bearing; lines found there are not reported as ' + FAULTS[name]);
            }
            continue;
        }
        let confidence = ind.harmonics >= 3 ? 'high' : 'medium';
        const lines = step === 1 ? '1x-' + ind.harmonics + 'x' : Array.from({ length: ind.harmonics }, (_, i) => step * (i + 1) + 'x').join(', ');
        let evidence = name + ' ' + lines + ' above ' + threshold + 'x background (' + step + 'x ratio ' + fmt(ind.ratio) + 'x)';
        if (name === 'BPFI' && confidence !== 'high') {
            const lo = ratioAt(envSpec, ind.freq - result.speed.hz);
            const hi = ratioAt(envSpec, ind.freq + result.speed.hz);
            if ((lo && lo.ratio >= threshold) || (hi && hi.ratio >= threshold)) {
                confidence = 'high';
                evidence += ' with 1X sidebands';
            }
        }
        out.push({ fault: FAULTS[name], confidence, evidence });
    }

    const { x1, x2, x2_x1 } = result.shaft;
    if (x1 > 0 && x1 >= shaftMin && x2_x1 < 0.5) {
        out.push({
            fault: 'unbalance',
            confidence: 'medium',
            evidence: '1X dominant (' + fmt(x1) + ' mm/s, 2X/1X ' + fmt(x2_x1) + '); unbalance suspected'
        });
    }
    if (x2 >= shaftMin && x2_x1 >= 0.5) {
        out.push({
            fault: 'misalignment',
            confidence: x2_x1 >= 1.5 ? 'high' : 'medium',
            evidence: '2X ' + fmt(x2) + ' mm/s, 2X/1X ' + fmt(x2_x1)
        });
    }
    return out.sort(bySeverity);
}

/**
 * Full diagnosis of an acceleration waveform.
 *
 * @param {number[]} samples acceleration samples
 * @param {number} sampleRate Hz
 * @param {object} opts
 * @param {'g'|'m/s2'|'mm/s'|'in/s'|'um'|'mil'} [opts.unit='g'] input unit; shaft levels are always mm/s RMS
 * @param {number} [opts.rpm] measured speed; skips estimation
 * @param {number} [opts.nominalRpm] nameplate speed used for estimation
 * @param {number} [opts.tolerance=0.1] speed search range, fraction of nominal
 * @param {object} [opts.bearing] geometry or orders, see bearing.faultOrders
 * @param {number[]|'auto'} [opts.band=[500,2000]] envelope band, Hz, or 'auto' for the most impulsive band
 * @param {boolean} [opts.findings=true]
 * @param {number} [opts.threshold=3] background ratio threshold
 * @param {number} [opts.shaftMin=2.8] minimum 1X/2X level for shaft findings, mm/s
 * @param {number} [opts.peaks=5] envelope peaks to report
 * @param {boolean} [opts.averageShort=false] average the envelope spectrum of records of 30 to 45 revolutions too
 */
function analyze(samples, sampleRate, opts = {}) {
    const unitName = opts.unit || 'g';
    const unit = Object.prototype.hasOwnProperty.call(UNITS, unitName) ? UNITS[unitName] : null;
    if (!unit) { throw new RangeError('unit must be "g", "m/s2", "mm/s", "in/s", "um" or "mil"'); }
    const warnings = [];
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < samples.length; i++) {
        if (samples[i] < lo) { lo = samples[i]; }
        if (samples[i] > hi) { hi = samples[i]; }
    }
    if (hi === lo) { warnings.push('signal has no energy (flat or constant input)'); }
    const spec = spectrum(samples, sampleRate, { window: 'hann' });

    let speed;
    if (opts.rpm != null && opts.rpm !== '') {
        const rpm = Number(opts.rpm);
        if (!Number.isFinite(rpm) || rpm <= 0) { throw new RangeError('rpm must be a positive number'); }
        speed = { hz: rpm / 60, source: 'msg' };
    } else if (opts.nominalRpm != null && opts.nominalRpm !== '') {
        const nominal = Number(opts.nominalRpm);
        if (!Number.isFinite(nominal) || nominal <= 0) { throw new RangeError('nominal RPM must be a positive number'); }
        const length = segmentLength(nominal / 60, sampleRate);
        const steady = averagedSpectrum(samples, sampleRate, length, { window: 'hann' });
        speed = estimateShaftHz(steady, nominal / 60, { tolerance: opts.tolerance });
        if (speed.source === 'nominal') {
            warnings.push('no 1X peak found near nominal speed; using nominal');
        } else if (samples.length < 1.5 * length) { // too short for averagedSpectrum to average
            warnings.push('shaft speed estimated from fewer than ' + 1.5 * SEGMENT_REVOLUTIONS + ' revolutions may be an unrelated line; use a longer record or a measured msg.rpm');
        }
    } else {
        throw new RangeError('shaft speed unknown: set nominal RPM on the node or send msg.rpm');
    }

    if (opts.bearing && unit.kind === 'velocity') {
        warnings.push('envelope analysis on velocity input is less sensitive to bearing impacts; use acceleration if available');
    } else if (opts.bearing && unit.kind === 'displacement') {
        warnings.push('envelope analysis is not meaningful on displacement input; bearing indicators are not reliable, use acceleration for bearing faults');
    }

    const demodulated = envelope(samples, sampleRate, { band: opts.band || DEFAULT_BAND });
    warnings.push(...demodulated.warnings);
    const whole = spectrum(demodulated.envelope, sampleRate, { window: 'hann' });
    let blocks = { samples: demodulated.envelope, length: segmentLength(speed.hz, sampleRate) };
    if (opts.averageShort) { blocks = shortBlocks(blocks.samples, blocks.length); }
    const env = averagedSpectrum(blocks.samples, sampleRate, blocks.length, { window: 'hann' });

    const result = {
        speed: { hz: speed.hz, rpm: speed.hz * 60, source: speed.source },
        shaft: shaftIndicators(spec, speed.hz, opts.unit || 'g'),
        envelope: {
            band: demodulated.band,
            peaks: peaks(whole, opts.peaks == null ? 5 : opts.peaks).map(p => ({
                frequency: p.frequency,
                order: p.frequency / speed.hz,
                amplitude: p.amplitude
            }))
        }
    };

    if (opts.bearing) {
        const orders = faultOrders(opts.bearing);
        result.bearing = {};
        for (const name of NAMES) {
            if (orders[name] == null) { continue; }
            const freq = orders[name] * speed.hz;
            const ind = indicator(env, freq, { threshold: opts.threshold });
            if (ind === null) {
                result.bearing[name] = null;
                warnings.push(name + ' at ' + fmt(freq) + ' Hz cannot be resolved with this record length or sample rate');
                continue;
            }
            if (ind.truncated) { warnings.push(name + ' harmonics above the envelope spectrum range were skipped'); }
            result.bearing[name] = { order: orders[name], freq, amp: maxIn(whole, freq, searchHalfWidth(whole, freq)), ratio: ind.ratio, harmonics: ind.harmonics };
        }
    }

    if (opts.findings !== false) {
        result.findings = findings(result, env, { threshold: opts.threshold, shaftMin: opts.shaftMin, warnings, bearingFindings: unit.kind !== 'displacement' });
    }
    if (warnings.length) { result.warnings = warnings; }
    return result;
}

/**
 * Diagnosis of a sensor with several axes: each axis is analyzed by itself, its shaft speed included.
 *
 * @param {{x?: number[], y?: number[], z?: number[]}} samples samples of each axis
 * @param {number} sampleRate Hz
 * @param {object} opts as for analyze
 * @returns {{axes: object, findings?: object[]}} the analyze result of each axis, and the findings of all, each with its axis
 */
function analyzeAxes(samples, sampleRate, opts = {}) {
    const axes = eachAxis(samples, one => analyze(one, sampleRate, opts));
    if (!axes) { throw new TypeError('samples must have at least one of x, y and z'); }
    const result = { axes };
    if (opts.findings !== false) {
        result.findings = Object.keys(axes).flatMap(axis => axes[axis].findings.map(f => Object.assign({ axis }, f))).sort(bySeverity);
    }
    return result;
}

module.exports = { FAULTS, findings, analyze, analyzeAxes };
