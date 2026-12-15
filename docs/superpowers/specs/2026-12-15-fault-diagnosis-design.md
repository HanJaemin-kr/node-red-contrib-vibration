# Fault diagnosis nodes — design

- Date: 2026-12-15
- Status: approved (brainstorming), pending implementation plan
- Target release: v0.3.0 (additive, no breaking changes)

## Context and goal

The package today answers "how bad is it?" (time-domain features, FFT peaks,
ISO 10816/20816 zones). It does not answer "why?". This sub-project adds
fault-cause indicators: envelope analysis, rolling-element bearing defect
frequencies, and 1X/2X shaft indicators, plus optional simple rule-based
findings.

This is sub-project **A** of a four-part roadmap, chosen first because it is
the most differentiating feature in the Node-RED ecosystem and matches the
maintainers' domain:

| | Sub-project | Order |
|---|---|---|
| A | Fault diagnosis (this spec) | 1 |
| B | Trend / early warning (absorbs issue #2) | 2 |
| D | Visualisation / storage output formats (absorbs issue #1) | 3 |
| C | Sensor input adapters (generic decoders only) | 4 |

Each later sub-project gets its own spec.

## Decisions taken

1. Output **indicators plus findings**; findings can be switched off.
2. Shaft speed: `msg.rpm` wins; otherwise **estimate** the 1X peak around a
   configured nominal RPM; fall back to nominal when no clear peak.
3. Bearing input: **geometry or defect orders**; no bundled bearing catalog.
4. Two nodes: generic `vibration-envelope` and all-in-one
   `vibration-diagnose`. No shared config node for now (revisit in B).
5. Zero runtime dependencies, as today.

## Architecture

Computation stays in pure functions under `lib/`; nodes only map messages
and settings to those functions (existing pattern).

### `lib/fft.js` (changed)

- Add `ifftInPlace(re, im)` via the conjugate trick on the existing
  `fftInPlace` (conjugate, forward FFT, conjugate, divide by n).
- Add `interpolatePeak(spec, k)`: parabolic fit to the **log** amplitudes of
  the three bins around index `k` (Gaussian interpolation; linear-amplitude
  fitting was biased by ~0.05 bin with Hann in prototyping), returning
  `{ frequency, amplitude }`.
- Existing functions keep their behaviour and signatures.

### `lib/envelope.js` (new)

- `envelope(samples, sampleRate, { band: [lo, hi] })` returns the envelope
  waveform (array, same length as input). Method: remove mean, zero-pad to
  the next power of two, forward FFT, keep only positive-frequency bins with
  `lo <= f <= hi` (doubled), zero every other bin (DC, negative
  frequencies, out-of-band), inverse FFT, take the magnitude of the complex
  result, truncate to the input length. One FFT pair performs band-pass and
  Hilbert transform together.
- `envelopeSpectrum(samples, sampleRate, { band, window })` = `spectrum()`
  of `envelope()` with its mean removed. Returns the same shape as
  `spectrum()` plus `band` (the effective band after clamping).
- If `hi` exceeds Nyquist it is clamped and a warning string is returned in
  `warnings`. `lo >= hi` (after clamping) or `lo < 0` throws `RangeError`.
- If no positive-frequency FFT bin falls inside the band, `envelope()` adds
  the warning `band contains no FFT bins; widen the band or use a longer
  record`.

### `lib/bearing.js` (new)

- `faultOrders(spec)` accepts either:
  - geometry `{ balls, ballDiameter, pitchDiameter, contactAngle = 0 }`
    (diameters in any common unit, angle in degrees), or
  - orders `{ bpfo, bpfi, bsf, ftf }` (any subset, all positive numbers).
- Geometry formulas, with `r = (ballDiameter / pitchDiameter) * cos(angle)`:
  - `FTF  = 0.5 * (1 - r)`
  - `BPFO = balls / 2 * (1 - r)`
  - `BPFI = balls / 2 * (1 + r)`
  - `BSF  = pitchDiameter / (2 * ballDiameter) * (1 - r^2)` (ball spin
    frequency, 1x convention; some tables list 2x — document this)
- Returns `{ BPFO, BPFI, BSF, FTF }` orders (missing ones omitted when orders
  are given directly). Validation errors (`balls` not an integer >= 3,
  `ballDiameter >= pitchDiameter`, non-positive values, angle outside
  0–60°) throw `RangeError` with a field-specific message.

### `lib/speed.js` (new)

- `estimateShaftHz(spec, nominalHz, { tolerance = 0.1, minRatio = 3 })`:
  search `nominalHz * (1 ± tolerance)` for the largest local maximum,
  refine with `interpolatePeak`, compare to the background (see
  indicators). Returns `{ hz, source: 'estimated' }` when
  `ratio >= minRatio`, otherwise `{ hz: nominalHz, source: 'nominal' }`.
  `estimateShaftHz` keeps its own `minRatio = 3`, independent of the
  findings threshold.

### `lib/indicators.js` (new)

Split out of `diagnose.js` so `speed.js` can use the background ratio
without a circular dependency.

- `indicator(spec, freq, { threshold = 3, maxHarmonics = 4 })` returns
  `{ freq, amp, ratio, harmonics, truncated }` or `null` when unresolvable:
  - **search window** = `freq ± max(2 * resolution, 0.01 * freq)`;
    `amp` = max amplitude in the window.
  - **background** = median amplitude over `freq ± max(20 %, 10 bins)`
    excluding the search window (the 10-bin floor keeps enough points at
    low frequencies); `ratio = amp / background`, capped at 1e6 when the
    background is 0 and the amplitude is above 0; 0 when the amplitude is 0.
  - **harmonics** = count of consecutive harmonics 1x, 2x, … up to
    `maxHarmonics` whose own ratio >= `threshold`; harmonics above the top
    of the spectrum are skipped (and reported via a warning by the caller).
  - Unresolvable (returns `null`) when the search half-width exceeds
    `freq / 2`.
- `shaftIndicators(spec, shaftHz, unit)` returns `{ x1, x2, x3, x2_x1 }` in
  **mm/s RMS**: peak acceleration amplitude at `n * shaftHz` (max within
  the search window) converted with `a * g_or_1 / (2 * pi * f) * 1000 / sqrt(2)`.

### `lib/diagnose.js` (new)

- `findings(result, envSpec, opts)` applies the rules below and returns an
  array sorted by severity (high before medium).
- `analyze(samples, sampleRate, opts)` runs the whole pipeline (spectrum,
  speed, shaft indicators, envelope spectrum, bearing indicators, findings,
  warnings) and returns the node payload; the node only maps settings and
  message properties to `opts` and rounds the result.

### `lib/input.js` (changed)

- Add `roundDeep(value, digits)`: rounds every number inside nested plain
  objects and arrays (used for the node `decimals` setting).

## Node: `vibration-envelope`

Settings mirror `vibration-fft` (property, output, sample rate, window,
peak count, include spectrum, max frequency, decimals) plus **band low /
band high** (Hz, defaults 500 / 2000, overridable by `msg.band = [lo, hi]`).

Output:

```js
{ sampleRate, window, nfft, resolution, band: [lo, hi],
  peaks: [{ frequency, amplitude }],
  frequencies?, amplitudes?, warnings? }
```

Status: `peak 88.4 Hz` (green) or `no peaks` (grey).

## Node: `vibration-diagnose`

### Settings

- property / output / sample rate / decimals (as other nodes; the
  `decimals` default is empty, meaning no rounding)
- acceleration unit: `g` | `m/s2`
- nominal RPM (optional if every message carries `msg.rpm`)
- speed tolerance (default 10 %)
- bearing: mode `none` | `geometry` | `orders`, with the matching fields
- envelope band low / high (defaults 500 / 2000 Hz)
- findings on/off (default on); background ratio threshold (default 3);
  shaft minimum level (default 2.8 mm/s)

### Input

- `msg.payload`: acceleration waveform (array / typed array, as today)
- `msg.sampleRate`: overrides the setting
- `msg.rpm` (optional): overrides speed estimation
- `msg.bearing` (optional): object accepted by `faultOrders()`; overrides
  the node bearing settings for that message

### Speed resolution

1. `msg.rpm` present → use it, `source: 'msg'`.
2. Else estimate around nominal RPM (`estimateShaftHz`) → `'estimated'`.
3. No clear peak → nominal, `source: 'nominal'`, warning
   `"no 1X peak found near nominal speed; using nominal"`.
4. Neither `msg.rpm` nor nominal RPM → `done(err)`.

### Output (`msg.payload` by default)

```js
{
  speed:   { hz: 24.7, rpm: 1482, source: 'estimated' },
  shaft:   { x1: 4.1, x2: 1.6, x3: 0.3, x2_x1: 0.39 },      // mm/s RMS
  bearing: { BPFO: { order: 3.58, freq: 88.4, amp: 0.012, ratio: 6.1, harmonics: 3 },
             BPFI: { ... }, BSF: { ... }, FTF: { ... } },  // envelope spectrum, input unit
  envelope:{ band: [500, 2000], peaks: [{ frequency, order, amplitude }] },
  findings:[ { fault: 'outer-race', confidence: 'high',
               evidence: 'BPFO 1x-3x above 3x background (max 6.1x)' } ],
  warnings:[ ]                                               // omitted when empty
}
```

- `bearing` is omitted when bearing mode is `none` and no `msg.bearing`.
  An unresolvable bearing indicator is `null` with a warning.
- `findings` is omitted when findings are switched off.
- `envelope.peaks[].order` = `frequency / speed.hz`.

### Finding rules

| Fault | Condition | Confidence |
|---|---|---|
| `outer-race` (BPFO), `inner-race` (BPFI), `ball` (BSF), `cage` (FTF) | indicator `harmonics >= 2` (1x **and** 2x ratio >= threshold) | `high` if harmonics >= 3, or for BPFI when BPFI − 1X or BPFI + 1X has ratio >= threshold; otherwise `medium` |
| `unbalance` (wording: "1X dominant, unbalance suspected") | `x1 > 0`, `x1 >= shaftMin` and `x2_x1 < 0.5` | `medium` |
| `misalignment` | `x2 >= shaftMin` and `x2_x1 >= 0.5` | `high` if `x2_x1 >= 1.5`, else `medium` |

Why 2x is required: in prototyping, a lone 1x line crossed the 3x
threshold in pure noise (false `ball` finding) and in a real outer-race
signal (false `cage` at 4.8x). Requiring 1x and 2x gave 0/200 false
positives on noise while still detecting outer-race defects 50/50 at an
impact amplitude of 2.5x the noise level.

Out of scope for v1: looseness, gear mesh, electrical faults, multi-axis
rules.

### Status

Worst finding plus speed, e.g. `outer-race (high) · 1482 rpm` (red for
high, yellow for medium), `OK · 1482 rpm` (green) when none, grey ring when
findings are off.

## Error handling

- **Configuration errors** (validated on deploy: negative RPM, bad bearing
  geometry, `lo >= hi`): red ring status with the message; incoming messages
  are rejected with the same error. Both `vibration-envelope` and
  `vibration-diagnose` validate the band at deploy time.
- **Message errors** (missing sample rate, empty or non-numeric input, no
  speed available, invalid `msg.bearing`): `done(err)` so Catch nodes see
  them; status red ring.
- **Degraded analysis is a warning, not an error**: band clamped to
  Nyquist, harmonics beyond spectrum skipped, indicator unresolvable
  (frequency resolution too coarse), speed fell back to nominal. The result
  is still sent, with reasons in `warnings`.

## Testing

Mocha, one spec file per new module under `test/lib/` plus
`test/nodes/diagnosis_nodes_spec.js` (picked up by the existing glob), and
a shared deterministic signal generator `test/signals.js` (seeded PRNG,
tones, bearing impact trains).

- `ifftInPlace`: round trip FFT → IFFT reproduces the input (1e-9).
- `envelope`: 3 kHz carrier amplitude-modulated at 88 Hz → largest envelope
  spectrum peak at 88 Hz ± one bin; band clamping warning above Nyquist.
- `faultOrders`: 6205 geometry (9 balls, Bd 7.94 mm, Pd 39.04 mm, 0°) →
  BPFO ≈ 3.585, BPFI ≈ 5.415, FTF ≈ 0.398, BSF ≈ 2.357 (±0.01); orders
  pass-through; each validation error.
- `estimateShaftHz`: 24.7 Hz tone with nominal 25 Hz → 24.7 ± 0.1 Hz,
  `'estimated'`; noise only → `'nominal'`.
- `indicator` / `findings` with synthetic signals: outer-race impacts at
  BPFO exciting a resonance → `outer-race`; dominant 1X → `unbalance`;
  strong 2X → `misalignment`; white noise → no findings.
- Real-data check: **not bundled.** The CWRU Bearing Data Center publishes
  its files without an explicit redistribution licence, so no excerpt goes
  into the MIT package. Validation against CWRU (or site data) is a manual
  step documented in the plan, not a CI test.
- Node tests with `node-red-node-test-helper`: config validation,
  `msg.rpm` / `msg.bearing` overrides, warnings, error paths, findings off.

## Documentation and release

- README.md and README.ko.md: both nodes, input/output examples, limits
  (single axis; thresholds are starting points needing on-site tuning; BSF
  1x convention; envelope band must cover the bearing resonance).
- New example `examples/bearing-diagnosis.json` (outer-race simulator →
  diagnose → debug), **including a `tab` node and `z` on every node** so it
  runs when used directly as `flows.json`.
- Fix existing `examples/vibration-monitoring.json` the same way (it
  currently has no tab, so its nodes do not run when loaded as a flow file).
- `package.json` `node-red.nodes`: register both new nodes; add keywords
  `bearing`, `envelope`, `fault-diagnosis`.
- CHANGELOG `[0.3.0]`; release via the existing tag-triggered workflow.

## Additions before release

Small additions made after the first implementation, still part of v0.3.0.

- A1. `vibration-diagnose` accepts `msg.band` (array), same rule as the
  envelope node; otherwise the node setting applies.
- A2. When `result.warnings` is non-empty the status uses `shape: 'ring'` and
  appends ` · N warning(s)` to the text; fill colours stay per case.
- A3. `resolveBand`: if `lo < hi` before clamping but `lo >= hi` after
  clamping to Nyquist, throw "band low ... is at or above Nyquist ...". The
  "band low must be lower than band high" message stays for `lo >= hi`
  before clamping.
- A4. `toSamples(value, { maxLength })` rejects inputs over `MAX_SAMPLES =
  1048576` (checked before copying). Nodes read `vibrationMaxSamples` from
  `settings.js`. `vibration-zone` takes a single number and is unchanged.
- B. `vibration-diagnose` adds `changed` (findings on only): the signature
  `fault:confidence` of all findings, sorted, compared with the previous
  message of the same `msg.topic` (per-topic Map, cleared on close; true for
  the first message). Option `onlyOnChange` (default off) sends only when
  `changed` is true; the status is updated either way. With findings off,
  `changed` is not added and `onlyOnChange` is ignored.
- C. Input units. `accelUnit` keeps its name; values `g` and `m/s2` are
  unchanged. Added velocity `mm/s`, `in/s` and displacement `um`, `mil`
  (1 mil = 25.4 um), defined in one `UNITS` table (`kind`, `toSI`) in
  `lib/indicators.js`. Shaft levels are converted to mm/s RMS for every unit
  (acceleration / (2 pi f), velocity as is, displacement * 2 pi f). Velocity
  input warns that envelope analysis is less sensitive to bearing impacts;
  displacement input warns that envelope analysis is not meaningful and
  produces no bearing findings (unbalance and misalignment still apply).
