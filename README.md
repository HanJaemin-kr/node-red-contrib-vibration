[![npm version](https://img.shields.io/npm/v/node-red-contrib-vibration.svg)](https://www.npmjs.com/package/node-red-contrib-vibration)
[![CI](https://github.com/HanJaemin-kr/node-red-contrib-vibration/actions/workflows/test.yml/badge.svg)](https://github.com/HanJaemin-kr/node-red-contrib-vibration/actions/workflows/test.yml)

English | [한국어](https://github.com/HanJaemin-kr/node-red-contrib-vibration/blob/main/README.ko.md) | [日本語](https://github.com/HanJaemin-kr/node-red-contrib-vibration/blob/main/README.ja.md)

# node-red-contrib-vibration

Node-RED nodes for machine vibration analysis: time-domain features, FFT and envelope spectra,
bearing and shaft fault indicators, and configurable severity zones with ISO 10816 / ISO 20816 presets.

Built for condition monitoring and predictive maintenance flows: take a waveform from an
accelerometer, turn it into numbers an operator can act on, raise an alarm when a machine
moves into a worse zone, and point at the likely cause.

![The bearing-diagnosis example in the Node-RED editor: the diagnose node reports an outer-race defect with high confidence](https://raw.githubusercontent.com/HanJaemin-kr/node-red-contrib-vibration/main/docs/images/bearing-diagnosis.png)

```
[accelerometer] → [features] → [zone] → alarm / dashboard / database
                ↘ [fft] → spectrum peaks
                ↘ [diagnose] → bearing / unbalance / misalignment findings
```

## Try it

With Docker, `cd demo && docker compose up --build` starts Node-RED, InfluxDB and Grafana with a simulated pump
and the dashboard already loaded (open http://localhost:3000). See [demo/](demo/README.md).

## Install

From the Node-RED palette manager, search for `node-red-contrib-vibration`, or:

```sh
cd ~/.node-red
npm install node-red-contrib-vibration
```

Requires Node-RED 3.0 or later and Node.js 24 or later. No native dependencies.

## Nodes

### features

Time-domain features of a waveform (`msg.payload` as an array or typed array):

`count, mean, rms, peak, peakToPeak, stdDev, crestFactor, shapeFactor, impulseFactor, skewness, kurtosis`

When the input is acceleration (g or m/s²), it can also compute **velocity RMS in mm/s** over a
frequency band (default 10–1000 Hz), the quantity most severity charts use.

### fft

Single-sided amplitude spectrum with Hann, Hamming, Blackman or rectangular windows, corrected for
the window's coherent gain. Reports the largest peaks and, optionally, the full spectrum up to a
chosen frequency.

Optional **frequency bands** add the RMS of each band to the output as `bands: [{ name, fromHz, toHz, rms }]`,
in input units. Give a band in Hz, or in orders of the running speed (for example 0.5–1.5x) with the speed in
`msg.rpm`. `msg.bands` overrides the configured bands per message (up to 64 bands):

```js
msg.bands = [
  { name: '1X', fromOrder: 0.5, toOrder: 1.5 },
  { name: 'high', fromHz: 1000, toHz: 5000 }
];
```

### zone

Classifies a value (usually velocity RMS) into zone **A, B, C or D**.

| Preset | Status | Values |
| --- | --- | --- |
| ISO 20816-3:2022 | current (revision in progress) | industry-cited |
| ISO 20816-3 Edition 2 | draft | none bundled: enter your own |
| ISO 10816-3:2009 | withdrawn | industry-cited |
| ISO 10816-1:1995 | withdrawn | industry-cited |
| Custom | — | your own boundaries and unit |
| Baseline-relative | — | your machine's baseline × ratios |

Withdrawn editions are kept because many sites still write them into their specifications.
Any preset can be overridden with custom boundaries, and `msg.boundaries` overrides them per message.
The node can send only when the zone changes, tracked separately per `msg.topic`.
An optional **hysteresis** (in %, off by default) stops a value on a boundary from flipping zones: the node
returns to a better zone only once the value is below the boundary by that percentage (with 5 % and a
boundary of 2.8 mm/s, below 2.66 mm/s). Moving to a worse zone stays immediate.

For machines the standards do not cover, **Baseline-relative** mode multiplies the machine's own baseline
(for example its velocity RMS when known to be healthy) by three ratios for A/B, B/C and C/D. With the
default ratios 1.25, 1.5 and 2, the node warns (zone C) at 1.5× and alarms (zone D) at 2× the baseline;
the defaults are starting points, not values from a standard. Set the baseline on the node or send it as
`msg.baseline`.

> **About the preset values.** They are the boundary values commonly cited in industry literature
> and instrument manuals for the named documents. They are not taken from the standards' texts, and
> they have not been verified against them. Treat them as recommendations: check them against your own
> copy of the document or your site's alarm policy before relying on them. This project is not
> affiliated with or endorsed by ISO.

### envelope

Envelope spectrum: band-pass around a structural resonance (default 500–2000 Hz), demodulate with a
Hilbert transform, then take the amplitude spectrum. Repetitive impacts, such as rolling elements
passing a bearing defect, appear as peaks at their repetition rate. `msg.band = [low, high]`
overrides the band; `msg.band = 'auto'` chooses the most impulsive band between 500 Hz and 10 kHz for each message.

### diagnose

Fault-cause indicators from a vibration waveform (acceleration, velocity or displacement), in one node:

- **Shaft speed**: `msg.rpm` if present, otherwise the 1X peak near the nominal speed (± tolerance),
  falling back to nominal with a warning. An estimate from a record under about 45 revolutions also adds a
  warning, because it can be an unrelated line; use a longer record or a measured `msg.rpm`.
- **Shaft levels**: 1X, 2X, 3X in mm/s RMS and the 2X/1X ratio.
- **Bearing defects**: BPFO, BPFI, BSF and FTF from bearing geometry (balls, ball and pitch diameter,
  contact angle) or catalogue orders, each with its envelope amplitude, ratio to the surrounding
  background and number of consecutive harmonics. `msg.bearing` overrides the setting.
  For records longer than about 45 shaft revolutions, the ratio and harmonics come from an average over blocks of 30, so a longer
  record gives a steadier result. The amplitude comes from the whole record. **Average records of 30 to 45 revolutions** (off by
  default) does it for these too: fewer false findings on healthy bearings, but some weak race faults are missed.
- **Findings** (optional): `outer-race`, `inner-race`, `ball`, `cage` when 1x and 2x of a defect
  frequency stand out (high confidence with 3+ harmonics, or inner-race lines with 1X sidebands);
  for `ball`, 2x and 4x also count, because a ball defect strikes both races in each turn;
  `unbalance` when 1X dominates and `misalignment` when 2X is strong.
  When a defect frequency coincides with a multiple of the shaft speed (BSF of a 6203 is 1.99X), that finding is withheld
  with a warning. A flat or zero-energy signal produces a `warnings` entry and no findings.
  Input may be acceleration (g, m/s²), velocity (mm/s, in/s) or displacement (µm, mil); shaft levels are
  always reported in mm/s RMS. Velocity input adds a warning (envelope analysis is less sensitive to bearing
  impacts); displacement input adds a warning and produces no bearing findings.
  The output carries `changed` (true when the findings differ from the previous message of the same
  `msg.topic`); enable "Only send when findings change" to forward only those messages.
  `msg.band` overrides the envelope band per message, like the envelope node.

```js
{
  speed:   { hz: 25.0, rpm: 1500, source: 'estimated' },
  shaft:   { x1: 4.1, x2: 1.6, x3: 0.3, x2_x1: 0.39 },
  bearing: { BPFO: { order: 3.585, freq: 89.6, amp: 0.05, ratio: 355, harmonics: 4 }, ... },
  envelope:{ band: [2000, 4000], peaks: [{ frequency: 90, order: 3.6, amplitude: 0.05 }, ...] },
  findings:[{ fault: 'outer-race', confidence: 'high', evidence: 'BPFO 1x-4x above 3x background (1x ratio 355.3x)' }]
}
```

For a sensor with several axes, send `{ x: [...], y: [...], z: [...] }`, or two of them. Each axis is analyzed by itself, its shaft
speed included, and `findings` holds those of all axes. `changed` looks at all of them, and the length limit applies to each axis.
`findings`, `changed`, and the levels, `findingCount` and `worstLevel` of the flat output cover only the axes in that message: a
`worstLevel` of 0 says nothing about an axis that is missing, so check that its own fields, such as `y_worstLevel`, are there.

```js
{
  axes:     { x: { speed, shaft, bearing, envelope, findings }, y: { ... }, z: { ... } },
  findings: [{ axis: 'x', fault: 'outer-race', confidence: 'high', evidence: '...' }]
}
```

> **Limits.** Findings are screening aids, not a diagnosis. A single sensor axis cannot tell unbalance
> from other 1X causes; the default thresholds (3x background, 2.8 mm/s) are starting points to tune
> against known-good and known-faulty machines; the envelope band must contain a resonance excited by
> the impacts. BSF uses the 1x ball spin convention; some catalogues list twice that value.
> On public recordings, race faults are found more often than not and ball faults mostly missed: see the
> [benchmark and its limits](https://github.com/HanJaemin-kr/node-red-contrib-vibration/blob/main/bench/README.md#limits-of-these-results).

### trend

Tracks a numeric feature over time, for example `velocityRms` from features or `bearing.BPFO.ratio` from diagnose (set the
input property to `payload.velocityRms`), and reports how fast it is changing. Each `msg.topic` has its own history. The output
is `msg.payload = { value, ewma, slopePerHour, count }`:

- `ewma` is the exponentially weighted moving average (smoothing factor 0 to 1, default 0.2).
- `slopePerHour` is the least-squares slope in value units per hour over a window of the last N samples or of a time span
  in minutes or hours; it is `null` until the window holds two points with different times. With the **flat** format, `slopePerHour` is omitted while it is `null` or not finite.
- `msg.timestamp` (milliseconds, a Date or a date string) sets the time of a value, otherwise the arrival time is used.
  `msg.reset` forgets the history of the topic.

To keep the history over a restart, enable "Keep the history in the node context" and use a persistent context store
(`contextStorage` in settings.js); with the default in-memory store it is lost on restart.

### Input length limit

Nodes reject inputs longer than 1,048,576 samples. Raise or lower the limit in Node-RED's `settings.js`:

```js
vibrationMaxSamples: 2097152,
```

### Storing and charting results

features, fft, envelope, diagnose and trend have a **Format** option (default: object, unchanged):

- **Flat numbers** writes `msg.payload` as a flat object of numbers, for example `rms`, `peak1_freq`,
  `peak1_amp`, `x1`, `BPFO_ratio` and, for diagnose, `level_<fault>` such as `level_outer_race` (0 none, 1 medium, 2 high) and
  `worstLevel`. `msg.tags` gets `topic` from `msg.topic` (string, number or boolean) and keeps tags set earlier in the flow. For
  [node-red-contrib-influxdb](https://flows.nodered.org/node/node-red-contrib-influxdb), join them with a change
  node (`msg.payload` = JSONata `[payload, tags]`) and connect it to an influxdb out node.
- **Series** (fft and envelope) writes `[{ x: frequency, y: amplitude }]`, limited by the "Up to" frequency,
  for a Dashboard 2 chart.
- **Document** (features, fft, envelope and diagnose) writes one document for MongoDB, `{ ts, topic, meta, <node>: result }`, so a
  field has a path such as `diagnose.bearing.BPFO.ratio`. `ts` is a Date from `msg.timestamp` (milliseconds, a Date or a date
  string), otherwise the arrival time. `meta` holds `topic`, `node`, `sampleRate`, `unit` and the package `version`; fft and envelope
  take the unit from `msg.unit`. With "Include full spectrum", fft and envelope add `spectrum: [{ frequency, amplitude }]` with at most
  500 bins (adjustable). Above that, each entry is the largest of a group of neighbouring bins, so the highest peaks stay, at their exact frequency.

Import **store-and-chart** from the examples for a working flow.

For InfluxDB 2 and Grafana, see [grafana/](grafana/README.md): an example flow (**influxdb-grafana**) and an
importable dashboard with velocity RMS and its trend, bearing indicators and fault levels.

For MongoDB, create a time series collection and an index for queries by machine once, in `mongosh`:

```js
db.createCollection('vibration', { timeseries: { timeField: 'ts', metaField: 'meta', granularity: 'seconds' } })
db.vibration.createIndex({ 'meta.topic': 1, 'meta.node': 1, ts: -1 })
```

Then connect the node to a mongodb4 node ([node-red-contrib-mongodb4](https://flows.nodered.org/node/node-red-contrib-mongodb4)) with the
operation `insertOne`. Import **mongodb** from the examples for a flow to start from. `topic` is in `meta` too because MongoDB groups
the documents of a time series by `meta`.

## Example

Import **Menu → Import → Examples → node-red-contrib-vibration**:

- **vibration-monitoring** simulates an accelerometer on a pump and runs it through features, fft and zone.
- **influxdb-grafana** simulates a pump and writes features, trend and diagnosis to InfluxDB for the Grafana dashboard in [grafana/](grafana/README.md).
- **store-and-chart** runs features with flat output (for InfluxDB) and fft with series output (for a chart).
- **mongodb** runs features, fft and diagnose with document output and gives one document each for `insertOne` of a MongoDB node.
- **bearing-diagnosis** simulates a pump with a 6205 bearing, alternating healthy and outer-race
  defect messages, and runs it through diagnose and envelope.
- **three-axis-diagnosis** simulates three accelerometer axes and sends them to one diagnose node. Click the Inject node and look for all three axes in Debug; only x has an outer-race finding.
- **trend** sends two topics with slowly rising values through the trend node to a debug node, showing value, ewma, slopePerHour and count per topic.
- **fft-bands-and-baseline** simulates a pump whose level rises, dips a little, and comes back down. The fft node reports RMS in 1X, 2X and high bands, and the zone node uses a baseline with hysteresis. Watch the zone stay in C during the dip.

## Programmatic use

The signal-processing helpers have no Node-RED dependency:

```js
const { stats, fft, zones, diagnose, velocity, trend } = require('node-red-contrib-vibration');

const f = stats.features(samples);
const v = fft.velocityRmsFromAcceleration(samples, 5120, { unit: 'g' });
const vd = velocity.velocityRms(samples, 5120, { unit: 'um' });
const zone = zones.classify(v, zones.getClass('iso20816-3-2022', 'group2-rigid').boundaries);
const d = diagnose.analyze(samples, 16384, {
    nominalRpm: 1500,
    bearing: { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04 },
    band: [2000, 4000]
});

const t = new trend.Trend({ maxPoints: 100, alpha: 0.2 });
const r = t.push(2.8, Date.now()); // { value, ewma, slopePerHour, count }
```

When a record contains a fractional number of cycles, the velocity RMS calculated from acceleration or displacement
can be off by a few percent. For steady vibration, try `window: 'hann'` with `velocity.velocityRms`,
`fft.velocityRmsFromAcceleration` or `fft.bandRms`. It works best when the record covers at least about 10 cycles
of the lowest frequency of interest and the tones are well inside the band. Near either edge, a Hann window can
spread energy outside the band and lower the reported RMS.

Keep the default (`'rectangular'`) for shorter records or when the vibration changes during the recording.
A Hann window gives more weight to the middle of the record than to the ends.

## Try it on real recordings

In a clone of this repository, `node bench/run.js` runs the diagnosis on your own CSV or MATLAB files, or scores it on a
public bearing dataset. See [bench/](https://github.com/HanJaemin-kr/node-red-contrib-vibration/blob/main/bench/README.md) for how to use it and the current results.

## Development

```sh
npm install
npm test
```

## Contributing

Contributions are welcome: code, measured signals from real machines, bearing data, presets with a cited
source, translations and bug reports.

- Start with a [`good first issue`](https://github.com/HanJaemin-kr/node-red-contrib-vibration/labels/good%20first%20issue)
  or pick a larger [`help wanted`](https://github.com/HanJaemin-kr/node-red-contrib-vibration/labels/help%20wanted) item from the roadmap.
- Ask questions or share what you built in [Discussions](https://github.com/HanJaemin-kr/node-red-contrib-vibration/discussions).
- Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup and how to share recordings, and the
  [code of conduct](CODE_OF_CONDUCT.md).

## Contributors

Thanks to everyone who has contributed so far!

<a href="https://github.com/HanJaemin-kr/node-red-contrib-vibration/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=HanJaemin-kr/node-red-contrib-vibration" alt="Contributors" />
</a>

## License

[MIT](LICENSE)
