'use strict';

const { analyze } = require('../lib/diagnose');
const { faultOrders } = require('../lib/bearing');
const { DEFAULT_BAND } = require('../lib/envelope');
const { toSamples, resolveSampleRate, round, roundDeep } = require('../lib/input');

function num(v, fallback) { return v === '' || v == null ? fallback : Number(v); }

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
        const property = config.property || 'payload';
        const output = config.output || 'payload';
        const decimals = num(config.decimals, null);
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
                const samples = toSamples(RED.util.getMessageProperty(msg, property));
                const sr = resolveSampleRate(msg, config.sampleRate);
                const runOpts = Object.assign({}, opts, {
                    rpm: msg.rpm,
                    bearing: msg.bearing != null ? msg.bearing : opts.bearing
                });
                const result = roundDeep(analyze(samples, sr, runOpts), decimals);
                RED.util.setMessageProperty(msg, output, result, true);

                const rpmText = round(result.speed.rpm, 0) + ' rpm';
                if (!result.findings) {
                    node.status({ fill: 'grey', shape: 'ring', text: rpmText });
                } else if (result.findings.length === 0) {
                    node.status({ fill: 'green', shape: 'dot', text: 'OK · ' + rpmText });
                } else {
                    const worst = result.findings[0];
                    node.status({ fill: SEVERITY_FILL[worst.confidence], shape: 'dot', text: worst.fault + ' (' + worst.confidence + ') · ' + rpmText });
                }
                send(msg);
                done();
            } catch (err) {
                node.status({ fill: 'red', shape: 'ring', text: err.message });
                done(err);
            }
        });
    }

    RED.nodes.registerType('vibration-diagnose', VibrationDiagnoseNode);
};
