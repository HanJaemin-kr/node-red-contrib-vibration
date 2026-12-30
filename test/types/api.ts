// Checked with `npm run test:types` (tsc --noEmit). Uses the public API through the declarations.
import vib = require('../../index');

const signal: number[] = Array.from({ length: 1024 }, (_, i) => Math.sin((2 * Math.PI * 50 * i) / 1024));

const f: vib.stats.Features = vib.stats.features(signal);
const rms: number = f.rms;

const spec: vib.Spectrum = vib.fft.spectrum(signal, 1024, { window: 'hann' });
const top: vib.Peak[] = vib.fft.peaks(spec, 3);
const interpolated: vib.Peak = vib.fft.interpolatePeak(spec, 50);
const velocityBand: { band: [number, number]; warnings: string[] } = vib.fft.resolveVelocityBand(undefined, 1000, 1024);
const bands: vib.fft.BandResult[] = vib.fft.bandsRms(signal, 1024, [{ name: 'low', fromHz: 10, toHz: 100 }]);

const accelerationRms: number = vib.fft.velocityRmsFromAcceleration(signal, 1024, { unit: 'm/s2' });

const v: { rms: number; band: number[]; warnings: string[] } = vib.velocity.velocityRms(signal, 1024, { unit: 'g' });

const zone: vib.Zone = vib.zones.classify(v.rms, [1.4, 2.8, 4.5]);
const held: vib.Zone = vib.zones.classifyWithHysteresis(2.7, [1.4, 2.8, 4.5], zone, 0.05);

const draftClass = vib.zones.getClass('iso20816-3-ed2', 'group2-rigid');
if (draftClass) {
    // @ts-expect-error Draft presets can omit boundaries.
    const firstBoundary: number = draftClass.boundaries[0];
    void firstBoundary;
}

const env = vib.envelope.envelopeSpectrum(signal, 1024, { band: [100, 400] });
vib.envelope.envelopeSpectrum(signal, 1024, { band: 'auto' });
const orders = vib.bearing.faultOrders({ balls: 8, ballDiameter: 7.9, pitchDiameter: 38.5 });
const diag: vib.diagnose.AnalyzeResult = vib.diagnose.analyze(signal, 1024, { rpm: 1500, averageShort: true });
const axes: vib.diagnose.AxesResult = vib.diagnose.analyzeAxes({ x: signal, z: signal }, 1024, { rpm: 1500 });
const decoded: number[] = vib.decode.decode(new Uint8Array(8), { type: 'int16' });

const decodedBuffer: number[] = vib.decode.decode(new ArrayBuffer(8));
// @ts-expect-error DataView is not supported by the runtime decoder.
vib.decode.decode(new DataView(new ArrayBuffer(8)));
// @ts-expect-error Multi-byte typed arrays are not accepted as raw byte views.
vib.decode.decode(new Uint16Array(8));

const t = new vib.trend.Trend({ maxPoints: 10 });
const point: vib.trend.TrendPoint = t.push(1.2, 0);

const state: vib.trend.TrendState = t.toJSON();
const restored: vib.trend.Trend = vib.trend.Trend.fromJSON(state, { maxPoints: 10 });

export { rms, top, interpolated, velocityBand, bands, accelerationRms, held, env, orders, diag, axes, decoded, decodedBuffer, point, restored };
