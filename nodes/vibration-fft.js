'use strict';

const { spectrum, peaks, bandsRms, validateBands } = require('../lib/fft');
const { DEFAULT_BINS, flatSpectrum, setTags, spectrumEnd, spectrumSeries, spectrumBins, documentTime, toDocument, resolveFormat } = require('../lib/format');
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
        const maxBins = config.maxBins === '' || config.maxBins == null ? DEFAULT_BINS : Number(config.maxBins);
        const format = resolveFormat(config.format, ['object', 'flat', 'series', 'document']);
        const decimals = config.decimals === '' || config.decimals == null ? null : Number(config.decimals);
        const bands = Array.isArray(config.bands) ? config.bands : [];
        const bandsError = validateBands(bands);
        if (bandsError) { node.status({ fill: 'red', shape: 'ring', text: bandsError }); }

        node.on('input', function (msg, send, done) {
            try {
                // Before the calculation: without msg.timestamp this is the arrival time.
                const ts = format === 'document' ? documentTime(msg) : null;
                const samples = toSamples(RED.util.getMessageProperty(msg, property), { maxLength });
                const sr = resolveSampleRate(msg, config.sampleRate);
                const spec = spectrum(samples, sr, { window: windowName });
                const r = v => round(v, decimals);
                let bandList = bands;
                if (msg.bands !== undefined) {
                    const err = validateBands(msg.bands);
                    if (err) { throw new RangeError('msg.bands: ' + err); }
                    bandList = msg.bands;
                } else if (bandsError) {
                    throw new RangeError(bandsError);
                }

                const result = {
                    sampleRate: sr,
                    window: windowName,
                    nfft: spec.nfft,
                    resolution: spec.resolution,
                    peaks: peaks(spec, peakCount).map(p => ({ frequency: r(p.frequency), amplitude: r(p.amplitude) }))
                };
                if (bandList.length > 0) {
                    const shaftHz = msg.rpm == null || msg.rpm === '' ? undefined : Number(msg.rpm) / 60;
                    result.bands = bandsRms(samples, sr, bandList, { shaftHz }).map(b => {
                        const o = { name: b.name };
                        if (b.fromOrder !== undefined) { o.fromOrder = b.fromOrder; o.toOrder = b.toOrder; }
                        o.fromHz = r(b.fromHz); o.toHz = r(b.toHz); o.rms = r(b.rms);
                        return o;
                    });
                }
                if (includeSpectrum && format === 'document') {
                    result.spectrum = spectrumBins(spec, maxFrequency, maxBins, r);
                } else if (includeSpectrum) {
                    const end = spectrumEnd(spec, maxFrequency);
                    result.frequencies = spec.frequencies.slice(0, end).map(r);
                    result.amplitudes = spec.amplitudes.slice(0, end).map(r);
                }
                if (format === 'series') {
                    RED.util.setMessageProperty(msg, output, spectrumSeries(spec, maxFrequency, r), true);
                } else if (format === 'flat') {
                    RED.util.setMessageProperty(msg, output, flatSpectrum(result), true);
                    setTags(msg);
                } else if (format === 'document') {
                    const source = { ts, topic: msg.topic, sampleRate: sr, unit: msg.unit };
                    RED.util.setMessageProperty(msg, output, toDocument('fft', result, source), true);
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
