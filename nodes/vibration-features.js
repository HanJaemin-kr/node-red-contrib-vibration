'use strict';

const { features } = require('../lib/stats');
const { resolveVelocityBand, velocityRmsFromAcceleration } = require('../lib/fft');
const { flatFeatures, setTags, documentTime, toDocument, resolveFormat } = require('../lib/format');
const { resolveMaxSamples, toSamples, resolveSampleRate, round } = require('../lib/input');

module.exports = function (RED) {
    function VibrationFeaturesNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;
        const maxLength = resolveMaxSamples(RED.settings && RED.settings.vibrationMaxSamples);
        const property = config.property || 'payload';
        const output = config.output || 'payload';
        const removeDc = config.removeDc !== false;
        const velocity = config.velocity === true;
        const accelUnit = config.accelUnit || 'g';
        const fmin = config.fmin === '' || config.fmin == null ? 10 : Number(config.fmin);
        const fmax = config.fmax === '' || config.fmax == null ? 1000 : Number(config.fmax);
        const format = resolveFormat(config.format, ['object', 'flat', 'document']);
        const decimals = config.decimals === '' || config.decimals == null ? null : Number(config.decimals);

        node.on('input', function (msg, send, done) {
            try {
                // Before the calculation: without msg.timestamp this is the arrival time.
                const ts = format === 'document' ? documentTime(msg) : null;
                const samples = toSamples(RED.util.getMessageProperty(msg, property), { maxLength });
                const result = features(samples, { removeDc });
                let warnings = [];
                let sr;
                if (format === 'document' && ['number', 'string'].includes(typeof msg.sampleRate) && Number(msg.sampleRate) > 0) {
                    sr = Number(msg.sampleRate);
                }
                if (velocity) {
                    sr = resolveSampleRate(msg, config.sampleRate);
                    const { band, warnings: bandWarnings } = resolveVelocityBand(fmin, fmax, sr);
                    result.velocityRms = velocityRmsFromAcceleration(samples, sr, { unit: accelUnit, fmin: band[0], fmax: band[1] });
                    result.velocityBand = band;
                    warnings = bandWarnings;
                }
                if (decimals != null) {
                    for (const k of Object.keys(result)) { result[k] = round(result[k], decimals); }
                }
                if (warnings.length) { result.warnings = warnings; }
                if (format === 'document') {
                    const source = { ts, topic: msg.topic, sampleRate: sr, unit: velocity ? accelUnit : msg.unit };
                    RED.util.setMessageProperty(msg, output, toDocument('features', result, source), true);
                } else {
                    RED.util.setMessageProperty(msg, output, format === 'flat' ? flatFeatures(result) : result, true);
                }
                if (format === 'flat') { setTags(msg); }
                const text = 'rms ' + round(result.rms, 4) + (velocity ? ' | v ' + round(result.velocityRms, 2) + ' mm/s' : '');
                node.status(warnings.length
                    ? { fill: 'yellow', shape: 'ring', text: text + ' · ' + warnings.length + (warnings.length === 1 ? ' warning' : ' warnings') }
                    : { fill: 'green', shape: 'dot', text });
                send(msg);
                done();
            } catch (err) {
                node.status({ fill: 'red', shape: 'ring', text: err.message });
                done(err);
            }
        });
    }

    RED.nodes.registerType('vibration-features', VibrationFeaturesNode);
};
