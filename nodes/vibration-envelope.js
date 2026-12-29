'use strict';

const { peaks } = require('../lib/fft');
const { envelopeSpectrum, resolveBand, DEFAULT_BAND } = require('../lib/envelope');
const { DEFAULT_BINS, flatSpectrum, setTags, spectrumEnd, spectrumSeries, spectrumBins, documentTime, toDocument, resolveFormat } = require('../lib/format');
const { resolveMaxSamples, toSamples, resolveSampleRate, num, round } = require('../lib/input');

module.exports = function (RED) {
    function VibrationEnvelopeNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;
        const maxLength = resolveMaxSamples(RED.settings && RED.settings.vibrationMaxSamples);
        const property = config.property || 'payload';
        const output = config.output || 'payload';
        const windowName = config.window || 'hann';
        const peakCount = num(config.peaks, 5);
        const includeSpectrum = config.includeSpectrum === true;
        const maxFrequency = num(config.maxFrequency, null);
        const maxBins = num(config.maxBins, DEFAULT_BINS);
        const format = resolveFormat(config.format, ['object', 'flat', 'series', 'document']);
        const decimals = num(config.decimals, null);
        const band = [num(config.bandLow, DEFAULT_BAND[0]), num(config.bandHigh, DEFAULT_BAND[1])];

        let configError = null;
        try { resolveBand(band, Number.MAX_SAFE_INTEGER); }
        catch (err) {
            configError = err;
            node.status({ fill: 'red', shape: 'ring', text: err.message });
        }

        node.on('input', function (msg, send, done) {
            if (configError) { done(configError); return; }
            try {
                // Before the calculation: without msg.timestamp this is the arrival time.
                const ts = format === 'document' ? documentTime(msg) : null;
                const samples = toSamples(RED.util.getMessageProperty(msg, property), { maxLength });
                const sr = resolveSampleRate(msg, config.sampleRate);
                const spec = envelopeSpectrum(samples, sr, { band: Array.isArray(msg.band) || msg.band === 'auto' ? msg.band : band, window: windowName });
                const r = v => round(v, decimals);

                const result = {
                    sampleRate: sr,
                    window: windowName,
                    nfft: spec.nfft,
                    resolution: spec.resolution,
                    band: spec.band,
                    peaks: peaks(spec, peakCount).map(p => ({ frequency: r(p.frequency), amplitude: r(p.amplitude) }))
                };
                if (includeSpectrum && format === 'document') {
                    result.spectrum = spectrumBins(spec, maxFrequency, maxBins, r);
                } else if (includeSpectrum) {
                    const end = spectrumEnd(spec, maxFrequency);
                    result.frequencies = spec.frequencies.slice(0, end).map(r);
                    result.amplitudes = spec.amplitudes.slice(0, end).map(r);
                }
                if (spec.warnings.length) { result.warnings = spec.warnings; }
                if (format === 'series') {
                    RED.util.setMessageProperty(msg, output, spectrumSeries(spec, maxFrequency, r), true);
                } else if (format === 'flat') {
                    RED.util.setMessageProperty(msg, output, flatSpectrum(result), true);
                    setTags(msg);
                } else if (format === 'document') {
                    const source = { ts, topic: msg.topic, sampleRate: sr, unit: msg.unit };
                    RED.util.setMessageProperty(msg, output, toDocument('envelope', result, source), true);
                } else {
                    RED.util.setMessageProperty(msg, output, result, true);
                }
                const top = result.peaks[0];
                node.status(top
                    ? { fill: 'green', shape: 'dot', text: 'peak ' + round(top.frequency, 1) + ' Hz' }
                    : { fill: 'grey', shape: 'ring', text: 'no peaks' });
                send(msg);
                done();
            } catch (err) {
                node.status({ fill: 'red', shape: 'ring', text: err.message });
                done(err);
            }
        });
    }

    RED.nodes.registerType('vibration-envelope', VibrationEnvelopeNode);
};
