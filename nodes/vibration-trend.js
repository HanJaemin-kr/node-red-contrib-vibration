'use strict';

const { Trend, toTimeMs, MAX_POINTS } = require('../lib/trend');
const { num, round } = require('../lib/input');
const { flatTrend, setTags, resolveFormat } = require('../lib/format');

const CONTEXT_KEY = 'trend';
const MAX_TOPICS = 1000;
const UNIT_MS = { minutes: 60000, hours: 3600000 };

module.exports = function (RED) {
    function VibrationTrendNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;
        const property = config.property || 'payload';
        const output = config.output || 'payload';
        const decimals = config.decimals === '' || config.decimals == null ? null : Number(config.decimals);
        const persist = config.persist === true;
        const format = resolveFormat(config.format, ['object', 'flat']);
        const windowUnit = config.windowUnit === 'minutes' || config.windowUnit === 'hours' ? config.windowUnit : 'samples';
        const windowSize = num(config.windowSize, windowUnit === 'samples' ? 50 : 60);
        const opts = {
            alpha: num(config.alpha, 0.2),
            maxPoints: windowUnit === 'samples' ? windowSize : MAX_POINTS,
            maxAgeMs: windowUnit === 'samples' ? 0 : windowSize * UNIT_MS[windowUnit]
        };

        // One trend per msg.topic
        const trends = new Map();
        // No prototype, so a topic such as "__proto__" is stored as an ordinary key
        const saved = Object.create(null);

        let configError = null;
        try {
            if (windowUnit !== 'samples' && !(windowSize > 0)) { throw new RangeError('the time window must be greater than 0'); }
            new Trend(opts);
        } catch (err) {
            configError = err;
            node.status({ fill: 'red', shape: 'ring', text: err.message });
        }

        // With persistence the history comes back from the node's context before the first message is handled.
        const ready = new Promise(resolve => {
            if (!persist || configError) { resolve(); return; }
            node.context().get(CONTEXT_KEY, function (err, data) {
                if (!err && data && typeof data === 'object') {
                    for (const key of Object.keys(data)) {
                        if (trends.size >= MAX_TOPICS) { break; }
                        trends.set(key, Trend.fromJSON(data[key], opts));
                        saved[key] = data[key];
                    }
                }
                resolve();
            });
        });

        function save() {
            if (!persist) { return; }
            node.context().set(CONTEXT_KEY, saved, function (err) { if (err) { node.warn(err); } });
        }

        node.on('input', async function (msg, send, done) {
            try {
                if (configError) { throw configError; }
                await ready;
                const key = msg.topic == null ? '' : String(msg.topic);

                if (msg.reset) {
                    trends.delete(key);
                    delete saved[key];
                    save();
                    node.status({ fill: 'grey', shape: 'ring', text: 'reset' });
                    done();
                    return;
                }

                const raw = RED.util.getMessageProperty(msg, property);
                const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
                const time = msg.timestamp == null ? Date.now() : toTimeMs(msg.timestamp);
                if (time === null) { throw new TypeError('msg.timestamp is not a time (a number of milliseconds, a Date or a date string)'); }

                let trend = trends.get(key);
                if (!trend) {
                    if (trends.size >= MAX_TOPICS) { throw new RangeError('more than ' + MAX_TOPICS + ' topics; send msg.reset to drop one'); }
                    trend = new Trend(opts);
                    trends.set(key, trend);
                }
                const result = trend.push(value, time);
                if (persist) {
                    saved[key] = trend.toJSON();
                    save();
                }
                if (decimals != null) {
                    result.value = round(result.value, decimals);
                    result.ewma = round(result.ewma, decimals);
                    result.slopePerHour = round(result.slopePerHour, decimals);
                }
                RED.util.setMessageProperty(msg, output, format === 'flat' ? flatTrend(result) : result, true);
                if (format === 'flat') { setTags(msg); }
                node.status({
                    fill: 'green', shape: 'dot',
                    text: 'ewma ' + round(result.ewma, 4) + (result.slopePerHour === null ? '' : ' | ' + round(result.slopePerHour, 4) + '/h')
                });
                send(msg);
                done();
            } catch (err) {
                node.status({ fill: 'red', shape: 'ring', text: err.message });
                done(err);
            }
        });
    }

    RED.nodes.registerType('vibration-trend', VibrationTrendNode);
};
