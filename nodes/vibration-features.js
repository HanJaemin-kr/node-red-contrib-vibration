'use strict';

const { features } = require('../lib/stats');
const { velocityRmsFromAcceleration } = require('../lib/fft');
const { MAX_SAMPLES, toSamples, resolveSampleRate, round } = require('../lib/input');

module.exports = function (RED) {
    function VibrationFeaturesNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;
        const maxLength = RED.settings && typeof RED.settings.vibrationMaxSamples === 'number' ? RED.settings.vibrationMaxSamples : MAX_SAMPLES;
        const property = config.property || 'payload';
        const output = config.output || 'payload';
        const removeDc = config.removeDc !== false;
        const velocity = config.velocity === true;
        const accelUnit = config.accelUnit || 'g';
        const fmin = config.fmin === '' || config.fmin == null ? 10 : Number(config.fmin);
        const fmax = config.fmax === '' || config.fmax == null ? 1000 : Number(config.fmax);
        const decimals = config.decimals === '' || config.decimals == null ? null : Number(config.decimals);

        node.on('input', function (msg, send, done) {
            try {
                const samples = toSamples(RED.util.getMessageProperty(msg, property), { maxLength });
                const result = features(samples, { removeDc });
                if (velocity) {
                    const sr = resolveSampleRate(msg, config.sampleRate);
                    result.velocityRms = velocityRmsFromAcceleration(samples, sr, { unit: accelUnit, fmin, fmax });
                    result.velocityBand = [fmin, fmax];
                }
                if (decimals != null) {
                    for (const k of Object.keys(result)) { result[k] = round(result[k], decimals); }
                }
                RED.util.setMessageProperty(msg, output, result, true);
                node.status({ fill: 'green', shape: 'dot', text: 'rms ' + round(result.rms, 4) + (velocity ? ' | v ' + round(result.velocityRms, 2) + ' mm/s' : '') });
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
