'use strict';

const zones = require('../lib/zones');
const { rememberTopic, num } = require('../lib/input');

const STATUS_FILL = { A: 'green', B: 'blue', C: 'yellow', D: 'red' };

module.exports = function (RED) {
    // Presets for the editor dropdowns.
    RED.httpAdmin.get('/vibration-zone/presets', RED.auth.needsPermission('vibration-zone.read'), function (req, res) {
        res.json({ statusAsOf: zones.STATUS_AS_OF, presets: zones.PRESETS });
    });

    function parseCustom(config) {
        const b = [config.ab, config.bc, config.cd].map(v => (v === '' || v == null ? NaN : Number(v)));
        return b;
    }

    function parseRatios(config) {
        return [config.rab, config.rbc, config.rcd].map((v, i) => (v === '' || v == null ? zones.DEFAULT_BASELINE_RATIOS[i] : Number(v)));
    }

    function toNumber(v) {
        return typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    }

    function VibrationZoneNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;
        const property = config.property || 'payload';
        const output = config.output || 'zone';
        const presetId = config.preset || 'iso20816-3-2022';
        const classId = config.machineClass || 'group2-rigid';
        const useBaseline = presetId === 'baseline';
        const useCustom = !useBaseline && (presetId === 'custom' || config.custom === true);
        const onlyOnChange = config.onlyOnChange === true;
        const lastZone = new Map();
        // Entered in percent; blank or 0 turns hysteresis off.
        const margin = num(config.hysteresis, 0) / 100;
        const hysteresisError = zones.validateHysteresis(margin) ? 'hysteresis must be from 0 up to (not including) 100 %' : null;

        // Resolve the configured boundaries once; report config problems at deploy time.
        let configured = null;
        let configError = null;
        let source;
        const preset = zones.getPreset(presetId);
        const cls = zones.getClass(presetId, classId);
        const ratios = useBaseline ? parseRatios(config) : null;
        // Ratio problems block every message; a missing node baseline only blocks messages without msg.baseline.
        const ratiosError = useBaseline ? zones.validateBaseline(1, ratios) : null;
        if (useBaseline) {
            const baseline = config.baseline === '' || config.baseline == null ? null : Number(config.baseline);
            if (ratiosError) {
                configError = ratiosError;
            } else if (baseline === null) {
                configError = 'no baseline: set one in the node or send msg.baseline';
            } else {
                configError = zones.validateBaseline(baseline, ratios);
                if (!configError) { configured = zones.baselineBoundaries(baseline, ratios); }
            }
            source = { type: 'baseline', baseline, ratios: ratios.slice(), from: 'config' };
        } else if (useCustom) {
            configured = parseCustom(config);
            configError = zones.validateBoundaries(configured);
            source = {
                type: 'custom',
                preset: preset ? preset.label : null,
                class: cls ? cls.label : null
            };
        } else if (!preset || !cls) {
            configError = 'unknown preset or machine class: ' + presetId + ' / ' + classId;
        } else if (cls.boundaries === null) {
            configError = preset.label + ' ships no boundary values; enable custom boundaries';
        } else {
            configured = cls.boundaries.slice();
            source = { type: 'preset', preset: preset.label, status: preset.status, class: cls.label, values: 'industry-cited' };
        }
        const unit = preset ? preset.unit : (config.unit || 'mm/s');

        const waitingForBaseline = useBaseline && !ratiosError && (config.baseline === '' || config.baseline == null);

        if (hysteresisError) {
            node.status({ fill: 'red', shape: 'ring', text: hysteresisError });
        } else if (waitingForBaseline) {
            node.status({ fill: 'grey', shape: 'ring', text: 'waiting for msg.baseline' });
        } else if (configError) {
            node.status({ fill: 'red', shape: 'ring', text: configError });
        } else {
            node.status({});
            if (preset && preset.status === 'withdrawn' && !useCustom) {
                node.log(preset.label + ' is withdrawn' + (preset.supersededBy ? ' (superseded by ' + preset.supersededBy + ')' : ''));
            }
        }

        node.on('input', function (msg, send, done) {
            try {
                if (hysteresisError) { throw new RangeError(hysteresisError); }
                let boundaries = configured;
                let src = source;
                if (msg.boundaries !== undefined) {
                    const err = zones.validateBoundaries(msg.boundaries);
                    if (err) { throw new RangeError('msg.boundaries: ' + err); }
                    boundaries = msg.boundaries.slice();
                    src = { type: 'msg' };
                } else if (useBaseline && msg.baseline !== undefined) {
                    if (ratiosError) { throw new RangeError(ratiosError); }
                    const baseline = toNumber(msg.baseline);
                    const err = zones.validateBaseline(baseline, ratios);
                    if (err) { throw new RangeError('msg.baseline: ' + err); }
                    boundaries = zones.baselineBoundaries(baseline, ratios);
                    src = { type: 'baseline', baseline, ratios: ratios.slice(), from: 'msg' };
                } else if (configError) {
                    throw new Error(configError);
                }

                const raw = RED.util.getMessageProperty(msg, property);
                const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
                if (typeof value !== 'number' || !Number.isFinite(value)) {
                    throw new TypeError('msg.' + property + ' must be a number (velocity RMS)');
                }
                const key = msg.topic === undefined ? '' : String(msg.topic);
                const previous = lastZone.get(key);
                const zone = zones.classifyWithHysteresis(value, boundaries, previous, margin);
                const changed = previous !== zone;
                rememberTopic(lastZone, key, zone);

                node.status({ fill: STATUS_FILL[zone], shape: 'dot', text: zone + ': ' + value + ' ' + unit });
                if (onlyOnChange && !changed) { done(); return; }

                RED.util.setMessageProperty(msg, output, { zone, value, unit, boundaries, changed, source: src }, true);
                send(msg);
                done();
            } catch (err) {
                node.status({ fill: 'red', shape: 'ring', text: err.message });
                done(err);
            }
        });

        node.on('close', function () { lastZone.clear(); });
    }

    RED.nodes.registerType('vibration-zone', VibrationZoneNode);
};
