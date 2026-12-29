'use strict';

const { analyze, analyzeAxes } = require('../lib/diagnose');
const { faultOrders } = require('../lib/bearing');
const { DEFAULT_BAND } = require('../lib/envelope');
const { flatDiagnosis, setTags, documentTime, toDocument, resolveFormat } = require('../lib/format');
const { resolveMaxSamples, toSamples, toAxes, resolveSampleRate, num, round, roundDeep, rememberTopic } = require('../lib/input');

/** Bearing object from node settings, or null when mode is 'none'. */
function bearingFromConfig(config) {
    if (config.bearingMode === 'geometry') {
        return {
            balls: num(config.balls, null),
            ballDiameter: num(config.ballDiameter, null),
            pitchDiameter: num(config.pitchDiameter, null),
            contactAngle: num(config.contactAngle, 0)
        };
    }
    if (config.bearingMode === 'orders') {
        return { bpfo: config.bpfo, bpfi: config.bpfi, bsf: config.bsf, ftf: config.ftf };
    }
    return null;
}

/** Throws a RangeError describing the first invalid setting. */
function validateConfig(opts) {
    if (opts.nominalRpm != null && !(opts.nominalRpm > 0)) { throw new RangeError('nominal RPM must be a positive number'); }
    if (!(opts.tolerance > 0 && opts.tolerance <= 0.5)) { throw new RangeError('speed tolerance must be between 0 and 50 %'); }
    const [lo, hi] = opts.band;
    if (!(lo >= 0) || !(lo < hi)) { throw new RangeError('envelope band low must be >= 0 and lower than band high'); }
    if (!(opts.threshold > 1)) { throw new RangeError('threshold must be greater than 1'); }
    if (!(opts.shaftMin >= 0)) { throw new RangeError('shaft minimum level must be zero or more'); }
    if (opts.bearing) { faultOrders(opts.bearing); }
}

const SEVERITY_FILL = { high: 'red', medium: 'yellow' };

module.exports = function (RED) {
    function VibrationDiagnoseNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;
        const maxLength = resolveMaxSamples(RED.settings && RED.settings.vibrationMaxSamples);
        const property = config.property || 'payload';
        const output = config.output || 'payload';
        const format = resolveFormat(config.format, ['object', 'flat', 'document']);
        const decimals = num(config.decimals, null);
        const onlyOnChange = config.onlyOnChange === true;
        const lastFindings = new Map();
        const opts = {
            unit: config.accelUnit || 'g',
            nominalRpm: num(config.nominalRpm, null),
            tolerance: num(config.tolerance, 10) / 100,
            bearing: bearingFromConfig(config),
            band: [num(config.bandLow, DEFAULT_BAND[0]), num(config.bandHigh, DEFAULT_BAND[1])],
            findings: config.findings !== false,
            threshold: num(config.threshold, 3),
            shaftMin: num(config.shaftMin, 2.8)
        };

        let configError = null;
        try { validateConfig(opts); }
        catch (err) {
            configError = err;
            node.status({ fill: 'red', shape: 'ring', text: err.message });
        }

        node.on('input', function (msg, send, done) {
            if (configError) { done(configError); return; }
            try {
                // First: without msg.timestamp this is the arrival time, and a bad time must not use up a change.
                const ts = format === 'document' ? documentTime(msg) : null;
                const input = RED.util.getMessageProperty(msg, property);
                const axes = toAxes(input, { maxLength });
                const samples = axes || toSamples(input, { maxLength });
                const sr = resolveSampleRate(msg, config.sampleRate);
                const runOpts = Object.assign({}, opts, {
                    rpm: msg.rpm,
                    band: Array.isArray(msg.band) || msg.band === 'auto' ? msg.band : opts.band,
                    bearing: msg.bearing != null ? msg.bearing : opts.bearing
                });
                const result = roundDeep((axes ? analyzeAxes : analyze)(samples, sr, runOpts), decimals);
                let changed = true;
                if (result.findings) {
                    const key = msg.topic === undefined ? '' : String(msg.topic);
                    const signature = result.findings.map(f => (f.axis || '') + ':' + f.fault + ':' + f.confidence).sort().join(',');
                    changed = lastFindings.get(key) !== signature;
                    rememberTopic(lastFindings, key, signature);
                    result.changed = changed;
                }
                if (format === 'flat') {
                    RED.util.setMessageProperty(msg, output, flatDiagnosis(result), true);
                    setTags(msg);
                } else if (format === 'document') {
                    const source = { ts, topic: msg.topic, sampleRate: sr, unit: opts.unit };
                    RED.util.setMessageProperty(msg, output, toDocument('diagnose', result, source), true);
                } else {
                    RED.util.setMessageProperty(msg, output, result, true);
                }

                const worst = result.findings && result.findings[0];
                const parts = axes ? Object.values(result.axes) : [result];
                const rpmText = round((axes && worst ? result.axes[worst.axis] : parts[0]).speed.rpm, 0) + ' rpm';
                const warnCount = parts.reduce((sum, part) => sum + (part.warnings ? part.warnings.length : 0), 0);
                const warnText = warnCount ? ' · ' + warnCount + (warnCount === 1 ? ' warning' : ' warnings') : '';
                const shape = warnCount ? 'ring' : 'dot';
                if (!result.findings) {
                    node.status({ fill: 'grey', shape: 'ring', text: rpmText + warnText });
                } else if (!worst) {
                    node.status({ fill: 'green', shape, text: 'OK · ' + rpmText + warnText });
                } else {
                    node.status({ fill: SEVERITY_FILL[worst.confidence], shape, text: (axes ? worst.axis + ': ' : '') + worst.fault + ' (' + worst.confidence + ') · ' + rpmText + warnText });
                }
                if (onlyOnChange && result.findings && !changed) { done(); return; }
                send(msg);
                done();
            } catch (err) {
                node.status({ fill: 'red', shape: 'ring', text: err.message });
                done(err);
            }
        });

        node.on('close', function () { lastFindings.clear(); });
    }

    RED.nodes.registerType('vibration-diagnose', VibrationDiagnoseNode);
};
