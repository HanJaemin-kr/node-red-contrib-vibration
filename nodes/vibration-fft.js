'use strict';

const { spectrum, peaks } = require('../lib/fft');
const { flatSpectrum, setTags, spectrumEnd, spectrumSeries, resolveFormat } = require('../lib/format');
const { resolveMaxSamples, toSamples, resolveSampleRate, round } = require('../lib/input');

module.exports = function (RED) {
    function VibrationFftNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;
        const maxLength = resolveMaxSamples(RED.settings && RED.settings.vibrationMaxSamples);
        const property = config.property || 'payload';
        const output = config.output || 'payload';
        const windowName = config.window || 'hann';
        const peakCount = config.peaks === '' || config.peaks == null ? 5 : Number(config.peaks);
        const includeSpectrum = config.includeSpectrum === true;
        const maxFrequency = config.maxFrequency === '' || config.maxFrequency == null ? null : Number(config.maxFrequency);
        const format = resolveFormat(config.format, ['object', 'flat', 'series']);
        const decimals = config.decimals === '' || config.decimals == null ? null : Number(config.decimals);

        node.on('input', function (msg, send, done) {
            try {
                const samples = toSamples(RED.util.getMessageProperty(msg, property), { maxLength });
                const sr = resolveSampleRate(msg, config.sampleRate);
                const spec = spectrum(samples, sr, { window: windowName });
                const r = v => round(v, decimals);

                const result = {
                    sampleRate: sr,
                    window: windowName,
                    nfft: spec.nfft,
                    resolution: spec.resolution,
                    peaks: peaks(spec, peakCount).map(p => ({ frequency: r(p.frequency), amplitude: r(p.amplitude) }))
                };
                if (includeSpectrum) {
                    const end = spectrumEnd(spec, maxFrequency);
                    result.frequencies = spec.frequencies.slice(0, end).map(r);
                    result.amplitudes = spec.amplitudes.slice(0, end).map(r);
                }
                if (format === 'series') {
                    RED.util.setMessageProperty(msg, output, spectrumSeries(spec, maxFrequency, r), true);
                } else if (format === 'flat') {
                    RED.util.setMessageProperty(msg, output, flatSpectrum(result), true);
                    setTags(msg);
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

    RED.nodes.registerType('vibration-fft', VibrationFftNode);
};
