# Fault Diagnosis Nodes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `vibration-envelope` and `vibration-diagnose` Node-RED nodes (envelope spectrum, shaft speed estimation, 1X/2X levels, bearing defect indicators and rule-based findings) and release them as v0.3.0.

**Architecture:** All signal processing lives in pure, dependency-free modules under `lib/` (`envelope`, `bearing`, `indicators`, `speed`, `diagnose`), each with its own mocha spec driven by deterministic synthetic signals from `test/signals.js`. The two nodes only map settings and message properties to `lib/diagnose.analyze()` / `lib/envelope.envelopeSpectrum()`, mirroring the existing `vibration-fft` node. Spec: `docs/superpowers/specs/2026-12-15-fault-diagnosis-design.md`.

**Tech Stack:** Node.js >= 24, Node-RED >= 3 (dev: node-red 5), mocha 12 + should + node-red-node-test-helper, ESLint 10 (flat config). No runtime dependencies.

**Branch:** `feat/fault-diagnosis` (already created; the spec is committed there).

**Prototype status:** every code block in this plan was run in a scratch worktree before the plan was written: 66 tests passing (33 existing + 24 lib + 9 node), ESLint clean, both nodes loaded in Node-RED 5 and the new example flow produced `outer-race (high)` on the faulty message and no findings on the healthy one.

---

## File map

| File | Status | Responsibility |
|---|---|---|
| `lib/fft.js` | modify | add `ifftInPlace`, `interpolatePeak` |
| `lib/envelope.js` | create | band validation, envelope waveform, envelope spectrum |
| `lib/bearing.js` | create | defect orders from geometry or given orders |
| `lib/indicators.js` | create | search window, background median, ratio, harmonic indicator, shaft 1X/2X/3X in mm/s |
| `lib/speed.js` | create | 1X estimation near nominal speed |
| `lib/diagnose.js` | create | finding rules and the full `analyze()` pipeline |
| `lib/input.js` | modify | add `roundDeep` |
| `nodes/vibration-envelope.{js,html}` | create | envelope node |
| `nodes/vibration-diagnose.{js,html}` | create | diagnose node |
| `test/signals.js` | create | deterministic synthetic signals (not a spec; mocha glob is `*_spec.js`) |
| `test/lib/{fft_inverse,envelope,bearing,indicators,speed,diagnose}_spec.js` | create | unit tests per module |
| `test/nodes/diagnosis_nodes_spec.js` | create | node tests |
| `examples/bearing-diagnosis.json` | create | example flow with a tab |
| `examples/vibration-monitoring.json` | modify | add a tab so it also runs as `flows.json` |
| `package.json`, `index.js`, `README.md`, `README.ko.md`, `CHANGELOG.md` | modify | registration, exports, docs, release notes |

Commands below assume the repository root as working directory. `npx mocha <file>` runs one spec; `npm test` runs all; `npm run lint` runs ESLint.

---

### Task 1: Inverse FFT and peak interpolation in `lib/fft.js`

**Files:**
- Modify: `lib/fft.js` (insert before `module.exports`, replace the export line)
- Create: `test/signals.js`
- Test: `test/lib/fft_inverse_spec.js`

- [ ] **Step 1: Create the shared signal generator `test/signals.js`**

```js
'use strict';

// Deterministic synthetic vibration signals for tests.

const G = 9.80665;

/** Seeded PRNG (mulberry32) returning floats in [0, 1). */
function rng(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function noise(n, amp, seed = 1) {
    const r = rng(seed);
    return Array.from({ length: n }, () => amp * (r() - 0.5) * 2);
}

function tone(n, fs, freq, amp, phase = 0) {
    return Array.from({ length: n }, (_, i) => amp * Math.sin(2 * Math.PI * freq * (i / fs) + phase));
}

function add(...signals) {
    return signals[0].map((_, i) => signals.reduce((s, x) => s + x[i], 0));
}

/** Peak acceleration in g of a sine whose velocity is `mmPerSecRms` at `freq`. */
function accelForVelocity(mmPerSecRms, freq) {
    return (mmPerSecRms * Math.SQRT2 / 1000) * (2 * Math.PI * freq) / G;
}

/**
 * Bearing defect simulation: impacts at `faultHz`, each ringing a damped
 * resonance at `resonanceHz`, plus optional amplitude modulation at `modHz`
 * (inner race passes through the load zone once per revolution).
 */
function impacts(n, fs, { faultHz, resonanceHz = 3000, amp = 1, decay = 800, modHz = 0, modDepth = 0 }) {
    const out = new Array(n).fill(0);
    const period = fs / faultHz;
    const ring = Math.ceil((5 / decay) * fs);
    for (let start = 0; start < n; start += period) {
        const s0 = Math.round(start);
        const t0 = s0 / fs;
        const a = amp * (modHz ? 1 + modDepth * Math.cos(2 * Math.PI * modHz * t0) : 1);
        for (let j = 0; j < ring && s0 + j < n; j++) {
            const t = j / fs;
            out[s0 + j] += a * Math.exp(-decay * t) * Math.sin(2 * Math.PI * resonanceHz * t);
        }
    }
    return out;
}

module.exports = { G, rng, noise, tone, add, accelForVelocity, impacts };
```

- [ ] **Step 2: Write the failing test `test/lib/fft_inverse_spec.js`**

```js
'use strict';

require('should');
const fft = require('../../lib/fft');
const sig = require('../signals');

describe('lib/fft inverse and interpolation', function () {
    it('round-trips FFT -> IFFT', function () {
        const x = sig.noise(256, 1, 7);
        const re = Float64Array.from(x), im = new Float64Array(256);
        fft.fftInPlace(re, im);
        fft.ifftInPlace(re, im);
        for (let i = 0; i < 256; i++) {
            re[i].should.be.approximately(x[i], 1e-9);
            im[i].should.be.approximately(0, 1e-9);
        }
    });

    it('interpolates a peak between bins', function () {
        const fs = 1024, n = 1024;
        const spec = fft.spectrum(sig.tone(n, fs, 100.3, 1), fs);
        const p = fft.interpolatePeak(spec, 100);
        p.frequency.should.be.approximately(100.3, 0.05);
    });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npx mocha test/lib/fft_inverse_spec.js`
Expected: FAIL with `TypeError: fft.ifftInPlace is not a function`

- [ ] **Step 4: Implement.** In `lib/fft.js`, insert this block directly above the `module.exports` line:

```js
/**
 * In-place inverse FFT (conjugate trick on fftInPlace), scaled by 1/n.
 */
function ifftInPlace(re, im) {
    const n = re.length;
    for (let i = 0; i < n; i++) { im[i] = -im[i]; }
    fftInPlace(re, im);
    for (let i = 0; i < n; i++) {
        re[i] /= n;
        im[i] = -im[i] / n;
    }
}

/**
 * Refine a spectral peak at bin k by fitting a parabola to the log amplitudes
 * of bin k and its neighbours (accurate for Hann-type windows). Falls back to
 * the bin itself at the spectrum edges or when a neighbour is zero.
 * @returns {{frequency:number, amplitude:number}}
 */
function interpolatePeak(spec, k) {
    const a = spec.amplitudes;
    if (k <= 0 || k >= a.length - 1 || !(a[k - 1] > 0 && a[k] > 0 && a[k + 1] > 0)) {
        return { frequency: spec.frequencies[k], amplitude: a[k] };
    }
    const y0 = Math.log(a[k - 1]), y1 = Math.log(a[k]), y2 = Math.log(a[k + 1]);
    const denom = y0 - 2 * y1 + y2;
    const d = denom === 0 ? 0 : (0.5 * (y0 - y2)) / denom;
    return { frequency: (k + d) * spec.resolution, amplitude: Math.exp(y1 - 0.25 * (y0 - y2) * d) };
}
```

and replace the export line with:

```js
module.exports = { G, WINDOWS, nextPow2, fftInPlace, ifftInPlace, spectrum, peaks, interpolatePeak, bandRms, velocityRmsFromAcceleration };
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx mocha test/lib/fft_inverse_spec.js` → Expected: 2 passing.
Run: `npm test` → Expected: 35 passing (existing 33 untouched).

- [ ] **Step 6: Commit**

```bash
git add lib/fft.js test/signals.js test/lib/fft_inverse_spec.js
git commit -m "Add inverse FFT and log-parabolic peak interpolation"
```

---

### Task 2: Envelope spectrum `lib/envelope.js`

**Files:**
- Create: `lib/envelope.js`
- Test: `test/lib/envelope_spec.js`

- [ ] **Step 1: Write the failing test `test/lib/envelope_spec.js`**

```js
'use strict';

require('should');
const fft = require('../../lib/fft');
const { envelope, envelopeSpectrum, resolveBand } = require('../../lib/envelope');
const sig = require('../signals');

describe('lib/envelope', function () {
    it('recovers the modulation frequency and depth of an AM signal', function () {
        const fs = 16384, n = 16384;
        const x = Array.from({ length: n }, (_, i) => {
            const t = i / fs;
            return (1 + 0.5 * Math.sin(2 * Math.PI * 88 * t)) * Math.sin(2 * Math.PI * 3000 * t);
        });
        const spec = envelopeSpectrum(x, fs, { band: [2500, 3500] });
        const top = fft.peaks(spec, 1)[0];
        top.frequency.should.be.approximately(88, spec.resolution);
        top.amplitude.should.be.approximately(0.5, 0.02);
        spec.band.should.eql([2500, 3500]);
        spec.warnings.should.eql([]);
    });

    it('returns an envelope as long as the input', function () {
        const x = sig.tone(1000, 8000, 1000, 1);
        const e = envelope(x, 8000, { band: [500, 1500] });
        e.envelope.length.should.equal(1000);
        e.envelope[500].should.be.approximately(1, 0.01);
    });

    it('clamps the band to Nyquist with a warning', function () {
        const r = resolveBand([500, 9000], 8000);
        r.band.should.eql([500, 4000]);
        r.warnings[0].should.match(/Nyquist/);
    });

    it('rejects invalid bands', function () {
        (() => resolveBand([2000, 500], 8000)).should.throw(/lower than/);
        (() => resolveBand([-1, 500], 8000)).should.throw(/non-negative/);
        (() => resolveBand([500], 8000)).should.throw(/\[low, high\]/);
        (() => resolveBand([5000, 9000], 8000)).should.throw(/lower than/);
    });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx mocha test/lib/envelope_spec.js`
Expected: FAIL with `Error: Cannot find module '../../lib/envelope'`

- [ ] **Step 3: Implement `lib/envelope.js`**

```js
'use strict';

const { nextPow2, fftInPlace, ifftInPlace, spectrum } = require('./fft');

const DEFAULT_BAND = [500, 2000];

/**
 * Validate a [low, high] band in Hz and clamp the high edge to Nyquist.
 * @returns {{band:number[], warnings:string[]}}
 */
function resolveBand(band, sampleRate) {
    if (!Array.isArray(band) || band.length !== 2) {
        throw new RangeError('band must be [low, high] in Hz');
    }
    let lo = Number(band[0]);
    let hi = Number(band[1]);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo < 0) {
        throw new RangeError('band edges must be non-negative numbers');
    }
    const warnings = [];
    const nyquist = sampleRate / 2;
    if (hi > nyquist) {
        warnings.push('band high ' + hi + ' Hz clamped to Nyquist ' + nyquist + ' Hz');
        hi = nyquist;
    }
    if (!(lo < hi)) { throw new RangeError('band low must be lower than band high'); }
    return { band: [lo, hi], warnings };
}

/**
 * Envelope of a band-limited signal. One FFT pair does the band-pass and the
 * Hilbert transform: keep positive-frequency bins inside the band (doubled),
 * zero everything else, inverse FFT, take the magnitude.
 *
 * @returns {{envelope:number[], band:number[], warnings:string[]}}
 */
function envelope(samples, sampleRate, opts = {}) {
    const n = samples.length;
    if (n < 2) { throw new RangeError('need at least 2 samples'); }
    if (!(sampleRate > 0)) { throw new RangeError('sampleRate must be a positive number'); }
    const { band, warnings } = resolveBand(opts.band || DEFAULT_BAND, sampleRate);

    let mean = 0;
    for (let i = 0; i < n; i++) { mean += samples[i]; }
    mean /= n;

    const nfft = nextPow2(n);
    const re = new Float64Array(nfft);
    const im = new Float64Array(nfft);
    for (let i = 0; i < n; i++) { re[i] = samples[i] - mean; }
    fftInPlace(re, im);

    const half = nfft / 2;
    for (let k = 0; k < nfft; k++) {
        const f = (k * sampleRate) / nfft;
        if (k > 0 && k < half && f >= band[0] && f <= band[1]) {
            re[k] *= 2;
            im[k] *= 2;
        } else {
            re[k] = 0;
            im[k] = 0;
        }
    }
    ifftInPlace(re, im);

    const env = new Array(n);
    for (let i = 0; i < n; i++) { env[i] = Math.hypot(re[i], im[i]); }
    return { envelope: env, band, warnings };
}

/**
 * Amplitude spectrum of the envelope (mean removed), same shape as spectrum()
 * plus the effective band and any warnings.
 */
function envelopeSpectrum(samples, sampleRate, opts = {}) {
    const e = envelope(samples, sampleRate, opts);
    const spec = spectrum(e.envelope, sampleRate, { window: opts.window || 'hann' });
    return Object.assign(spec, { band: e.band, warnings: e.warnings });
}

module.exports = { DEFAULT_BAND, resolveBand, envelope, envelopeSpectrum };
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npx mocha test/lib/envelope_spec.js` → Expected: 4 passing.

- [ ] **Step 5: Commit**

```bash
git add lib/envelope.js test/lib/envelope_spec.js
git commit -m "Add envelope and envelope spectrum (FFT band-pass + Hilbert)"
```

---

### Task 3: Bearing defect orders `lib/bearing.js`

**Files:**
- Create: `lib/bearing.js`
- Test: `test/lib/bearing_spec.js`

- [ ] **Step 1: Write the failing test `test/lib/bearing_spec.js`**

```js
'use strict';

require('should');
const { faultOrders } = require('../../lib/bearing');

// SKF 6205 deep-groove ball bearing (CWRU drive end).
const BEARING_6205 = { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04, contactAngle: 0 };

describe('lib/bearing', function () {
    it('computes 6205 defect orders from geometry', function () {
        const o = faultOrders(BEARING_6205);
        o.BPFO.should.be.approximately(3.585, 0.01);
        o.BPFI.should.be.approximately(5.415, 0.01);
        o.BSF.should.be.approximately(2.357, 0.01);
        o.FTF.should.be.approximately(0.398, 0.01);
    });

    it('passes orders through', function () {
        faultOrders({ bpfo: 3.58, bpfi: '5.42' }).should.eql({ BPFO: 3.58, BPFI: 5.42 });
    });

    it('rejects bad geometry and orders', function () {
        (() => faultOrders({ balls: 2, ballDiameter: 1, pitchDiameter: 5 })).should.throw(/balls/);
        (() => faultOrders({ balls: 9, ballDiameter: 5, pitchDiameter: 5 })).should.throw(/smaller than/);
        (() => faultOrders({ balls: 9, ballDiameter: -1, pitchDiameter: 5 })).should.throw(/ballDiameter/);
        (() => faultOrders(Object.assign({}, BEARING_6205, { contactAngle: 70 }))).should.throw(/contactAngle/);
        (() => faultOrders({ bpfo: 0 })).should.throw(/bpfo/);
        (() => faultOrders({})).should.throw(/geometry/);
        (() => faultOrders(null)).should.throw(/object/);
    });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx mocha test/lib/bearing_spec.js`
Expected: FAIL with `Error: Cannot find module '../../lib/bearing'`

- [ ] **Step 3: Implement `lib/bearing.js`**

```js
'use strict';

const NAMES = ['BPFO', 'BPFI', 'BSF', 'FTF'];

function positive(value, field) {
    const v = Number(value);
    if (!Number.isFinite(v) || v <= 0) { throw new RangeError('bearing ' + field + ' must be a positive number'); }
    return v;
}

/**
 * Bearing defect frequencies as multiples of shaft speed (orders).
 *
 * Accepts geometry { balls, ballDiameter, pitchDiameter, contactAngle (deg, default 0) }
 * or orders { bpfo, bpfi, bsf, ftf } (any subset). BSF is the ball spin
 * frequency (1x convention; some catalogues list 2x).
 *
 * @returns {{BPFO?:number, BPFI?:number, BSF?:number, FTF?:number}}
 */
function faultOrders(spec) {
    if (spec == null || typeof spec !== 'object') { throw new RangeError('bearing must be an object'); }

    if (spec.balls != null || spec.ballDiameter != null || spec.pitchDiameter != null) {
        const balls = Number(spec.balls);
        if (!Number.isInteger(balls) || balls < 3) { throw new RangeError('bearing balls must be an integer of at least 3'); }
        const bd = positive(spec.ballDiameter, 'ballDiameter');
        const pd = positive(spec.pitchDiameter, 'pitchDiameter');
        if (bd >= pd) { throw new RangeError('bearing ballDiameter must be smaller than pitchDiameter'); }
        const angle = spec.contactAngle == null || spec.contactAngle === '' ? 0 : Number(spec.contactAngle);
        if (!Number.isFinite(angle) || angle < 0 || angle > 60) {
            throw new RangeError('bearing contactAngle must be between 0 and 60 degrees');
        }
        const r = (bd / pd) * Math.cos((angle * Math.PI) / 180);
        return {
            BPFO: (balls / 2) * (1 - r),
            BPFI: (balls / 2) * (1 + r),
            BSF: (pd / (2 * bd)) * (1 - r * r),
            FTF: 0.5 * (1 - r)
        };
    }

    const out = {};
    for (const name of NAMES) {
        const raw = spec[name.toLowerCase()];
        if (raw != null && raw !== '') { out[name] = positive(raw, name.toLowerCase()); }
    }
    if (Object.keys(out).length === 0) {
        throw new RangeError('bearing needs geometry (balls, ballDiameter, pitchDiameter) or at least one order (bpfo, bpfi, bsf, ftf)');
    }
    return out;
}

module.exports = { NAMES, faultOrders };
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npx mocha test/lib/bearing_spec.js` → Expected: 3 passing.

- [ ] **Step 5: Commit**

```bash
git add lib/bearing.js test/lib/bearing_spec.js
git commit -m "Add bearing defect orders from geometry or catalogue orders"
```

---

### Task 4: Spectral indicators `lib/indicators.js`

**Files:**
- Create: `lib/indicators.js`
- Test: `test/lib/indicators_spec.js`

- [ ] **Step 1: Write the failing test `test/lib/indicators_spec.js`**

```js
'use strict';

require('should');
const fft = require('../../lib/fft');
const { indicator, shaftIndicators, background } = require('../../lib/indicators');
const sig = require('../signals');

function shouldBeNull(v) { (v === null).should.be.true(); }


describe('lib/indicators', function () {
    it('counts harmonics that stand out from the background', function () {
        const fs = 8192, n = 8192;
        const x = sig.add(sig.tone(n, fs, 90, 1), sig.tone(n, fs, 180, 0.6), sig.tone(n, fs, 270, 0.4), sig.noise(n, 0.01, 9));
        const spec = fft.spectrum(x, fs);
        const ind = indicator(spec, 90);
        ind.harmonics.should.equal(3);
        ind.ratio.should.be.above(3);
        ind.truncated.should.equal(false);
    });

    it('returns null when the frequency is too low for the resolution', function () {
        const spec = fft.spectrum(sig.noise(256, 1, 2), 1024); // 4 Hz bins
        shouldBeNull(indicator(spec, 10));
    });

    it('marks harmonics cut by the top of the spectrum', function () {
        const fs = 1024, n = 1024;
        const spec = fft.spectrum(sig.add(sig.tone(n, fs, 200, 1), sig.tone(n, fs, 400, 1), sig.noise(n, 0.01, 4)), fs);
        const ind = indicator(spec, 200);
        ind.harmonics.should.equal(2);
        ind.truncated.should.equal(true);
    });

    it('converts 1X/2X acceleration to mm/s RMS', function () {
        const fs = 4096, n = 4096;
        const x = sig.add(sig.tone(n, fs, 25, sig.accelForVelocity(5, 25)), sig.tone(n, fs, 50, sig.accelForVelocity(2, 50)));
        const s = shaftIndicators(fft.spectrum(x, fs), 25, 'g');
        s.x1.should.be.approximately(5, 0.1);
        s.x2.should.be.approximately(2, 0.1);
        s.x2_x1.should.be.approximately(0.4, 0.02);
    });

    it('uses the median as background', function () {
        const spec = { resolution: 1, frequencies: [], amplitudes: [] };
        for (let k = 0; k <= 200; k++) { spec.frequencies.push(k); spec.amplitudes.push(k === 100 ? 50 : 1); }
        background(spec, 100).should.equal(1);
    });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx mocha test/lib/indicators_spec.js`
Expected: FAIL with `Error: Cannot find module '../../lib/indicators'`

- [ ] **Step 3: Implement `lib/indicators.js`**

```js
'use strict';

const { G } = require('./fft');

const RATIO_CAP = 1e6;

/** Half-width of the window searched around a target frequency. */
function searchHalfWidth(spec, freq) {
    return Math.max(2 * spec.resolution, 0.01 * freq);
}

function topFrequency(spec) {
    return spec.frequencies[spec.frequencies.length - 1];
}

/** Largest amplitude within freq ± halfWidth. */
function maxIn(spec, freq, halfWidth) {
    const res = spec.resolution;
    const kLo = Math.max(0, Math.ceil((freq - halfWidth) / res));
    const kHi = Math.min(spec.amplitudes.length - 1, Math.floor((freq + halfWidth) / res));
    let amp = 0;
    for (let k = kLo; k <= kHi; k++) {
        if (spec.amplitudes[k] > amp) { amp = spec.amplitudes[k]; }
    }
    return amp;
}

/**
 * Median amplitude around freq (± max(20 %, 10 bins)), excluding the search window.
 */
function background(spec, freq) {
    const res = spec.resolution;
    const hw = searchHalfWidth(spec, freq);
    const bw = Math.max(0.2 * freq, 10 * res);
    const kLo = Math.max(1, Math.ceil((freq - bw) / res));
    const kHi = Math.min(spec.amplitudes.length - 1, Math.floor((freq + bw) / res));
    const values = [];
    for (let k = kLo; k <= kHi; k++) {
        if (Math.abs(k * res - freq) > hw) { values.push(spec.amplitudes[k]); }
    }
    if (values.length === 0) { return 0; }
    values.sort((a, b) => a - b);
    const mid = values.length >> 1;
    return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

/**
 * Amplitude and background ratio at freq, or null when freq's search window
 * runs past the top of the spectrum.
 * @returns {{amp:number, ratio:number}|null}
 */
function ratioAt(spec, freq) {
    const hw = searchHalfWidth(spec, freq);
    if (freq + hw > topFrequency(spec)) { return null; }
    const amp = maxIn(spec, freq, hw);
    const bg = background(spec, freq);
    const ratio = bg > 0 ? Math.min(amp / bg, RATIO_CAP) : RATIO_CAP;
    return { amp, ratio };
}

/**
 * Indicator for a defect frequency: amplitude, background ratio and the
 * number of consecutive harmonics (1x, 2x, ...) whose ratio >= threshold.
 * Returns null when the frequency cannot be resolved (search half-width
 * over freq / 2, or freq beyond the spectrum). `truncated` is true when
 * harmonics were cut short by the top of the spectrum.
 *
 * @returns {{freq:number, amp:number, ratio:number, harmonics:number, truncated:boolean}|null}
 */
function indicator(spec, freq, opts = {}) {
    const threshold = opts.threshold == null ? 3 : opts.threshold;
    const maxHarmonics = opts.maxHarmonics == null ? 4 : opts.maxHarmonics;
    if (!(freq > 0) || searchHalfWidth(spec, freq) > freq / 2) { return null; }
    const first = ratioAt(spec, freq);
    if (first === null) { return null; }

    let harmonics = 0;
    let truncated = false;
    for (let h = 1; h <= maxHarmonics; h++) {
        const r = h === 1 ? first : ratioAt(spec, h * freq);
        if (r === null) { truncated = true; break; }
        if (r.ratio < threshold) { break; }
        harmonics++;
    }
    return { freq, amp: first.amp, ratio: first.ratio, harmonics, truncated };
}

/**
 * 1X, 2X, 3X levels in mm/s RMS from an acceleration amplitude spectrum.
 * @param {'g'|'m/s2'} unit
 */
function shaftIndicators(spec, shaftHz, unit = 'g') {
    let factor;
    if (unit === 'g') { factor = G; }
    else if (unit === 'm/s2') { factor = 1; }
    else { throw new RangeError('unit must be "g" or "m/s2"'); }
    const level = n => {
        const f = n * shaftHz;
        const hw = searchHalfWidth(spec, f);
        if (f + hw > topFrequency(spec)) { return 0; }
        const a = maxIn(spec, f, hw);
        return ((a * factor) / (2 * Math.PI * f)) * 1000 / Math.SQRT2;
    };
    const x1 = level(1), x2 = level(2), x3 = level(3);
    return { x1, x2, x3, x2_x1: x1 > 0 ? x2 / x1 : 0 };
}

module.exports = { RATIO_CAP, searchHalfWidth, maxIn, background, ratioAt, indicator, shaftIndicators };
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npx mocha test/lib/indicators_spec.js` → Expected: 5 passing.

- [ ] **Step 5: Commit**

```bash
git add lib/indicators.js test/lib/indicators_spec.js
git commit -m "Add background-ratio, harmonic and shaft-level indicators"
```

---

### Task 5: Shaft speed estimation `lib/speed.js`

**Files:**
- Create: `lib/speed.js`
- Test: `test/lib/speed_spec.js`

- [ ] **Step 1: Write the failing test `test/lib/speed_spec.js`**

```js
'use strict';

require('should');
const fft = require('../../lib/fft');
const { estimateShaftHz } = require('../../lib/speed');
const sig = require('../signals');

describe('lib/speed', function () {
    it('estimates the 1X frequency near nominal', function () {
        const fs = 4096, n = 4096;
        const x = sig.add(sig.tone(n, fs, 24.7, 0.05), sig.noise(n, 0.001, 3));
        const spec = fft.spectrum(x, fs);
        const s = estimateShaftHz(spec, 25);
        s.source.should.equal('estimated');
        s.hz.should.be.approximately(24.7, 0.1);
    });

    it('falls back to nominal without a clear peak', function () {
        const fs = 4096, n = 4096;
        const spec = fft.spectrum(sig.noise(n, 0.01, 5), fs);
        estimateShaftHz(spec, 25).should.eql({ hz: 25, source: 'nominal' });
    });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx mocha test/lib/speed_spec.js`
Expected: FAIL with `Error: Cannot find module '../../lib/speed'`

- [ ] **Step 3: Implement `lib/speed.js`**

```js
'use strict';

const { interpolatePeak } = require('./fft');
const { ratioAt } = require('./indicators');

/**
 * Estimate shaft frequency from the 1X peak near a nominal frequency.
 * Falls back to nominal when no local maximum in the search range stands
 * out from the background by at least minRatio.
 *
 * @returns {{hz:number, source:'estimated'|'nominal'}}
 */
function estimateShaftHz(spec, nominalHz, opts = {}) {
    if (!(nominalHz > 0)) { throw new RangeError('nominal speed must be a positive number'); }
    const tolerance = opts.tolerance == null ? 0.1 : opts.tolerance;
    const minRatio = opts.minRatio == null ? 3 : opts.minRatio;
    const a = spec.amplitudes;
    const res = spec.resolution;
    const kLo = Math.max(1, Math.ceil((nominalHz * (1 - tolerance)) / res));
    const kHi = Math.min(a.length - 2, Math.floor((nominalHz * (1 + tolerance)) / res));

    let best = -1;
    for (let k = kLo; k <= kHi; k++) {
        if (a[k] > a[k - 1] && a[k] >= a[k + 1] && (best < 0 || a[k] > a[best])) { best = k; }
    }
    if (best >= 0) {
        const peak = interpolatePeak(spec, best);
        const r = ratioAt(spec, peak.frequency);
        if (r && r.ratio >= minRatio) { return { hz: peak.frequency, source: 'estimated' }; }
    }
    return { hz: nominalHz, source: 'nominal' };
}

module.exports = { estimateShaftHz };
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npx mocha test/lib/speed_spec.js` → Expected: 2 passing.

- [ ] **Step 5: Commit**

```bash
git add lib/speed.js test/lib/speed_spec.js
git commit -m "Add 1X shaft speed estimation near nominal speed"
```

---

### Task 6: Findings and the `analyze()` pipeline `lib/diagnose.js`, plus `roundDeep`

**Files:**
- Create: `lib/diagnose.js`
- Modify: `lib/input.js` (insert `roundDeep` before `module.exports`, replace export line)
- Test: `test/lib/diagnose_spec.js`, `test/lib/lib_spec.js` (append one test)

- [ ] **Step 1: Write the failing test `test/lib/diagnose_spec.js`**

```js
'use strict';

require('should');
const { faultOrders } = require('../../lib/bearing');
const { analyze } = require('../../lib/diagnose');
const sig = require('../signals');

// SKF 6205 deep-groove ball bearing (CWRU drive end).
const BEARING_6205 = { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04, contactAngle: 0 };

function shouldBeNull(v) { (v === null).should.be.true(); }


describe('lib/diagnose analyze', function () {
    const fs = 16384, n = 16384;
    const rpm = 1500, shaftHz = 25;
    const orders = faultOrders(BEARING_6205);

    function run(x, extra) {
        return analyze(x, fs, Object.assign({ unit: 'g', nominalRpm: rpm, bearing: BEARING_6205, band: [2000, 4000] }, extra));
    }

    it('detects an outer-race defect', function () {
        const x = sig.add(
            sig.tone(n, fs, shaftHz, sig.accelForVelocity(1, shaftHz)),
            sig.impacts(n, fs, { faultHz: orders.BPFO * shaftHz, amp: 0.5 }),
            sig.noise(n, 0.02, 11)
        );
        const r = run(x);
        r.speed.source.should.equal('estimated');
        r.speed.rpm.should.be.approximately(1500, 6);
        r.bearing.BPFO.harmonics.should.be.aboveOrEqual(3);
        r.findings[0].should.containDeep({ fault: 'outer-race', confidence: 'high' });
        r.findings.map(f => f.fault).should.not.containEql('inner-race');
    });

    it('detects an inner-race defect with 1X sidebands', function () {
        const x = sig.add(
            sig.tone(n, fs, shaftHz, sig.accelForVelocity(1, shaftHz)),
            sig.impacts(n, fs, { faultHz: orders.BPFI * shaftHz, amp: 0.5, modHz: shaftHz, modDepth: 0.8 }),
            sig.noise(n, 0.02, 12)
        );
        const r = run(x);
        r.findings.map(f => f.fault).should.containEql('inner-race');
        r.findings.find(f => f.fault === 'inner-race').confidence.should.equal('high');
    });

    it('flags unbalance when 1X dominates', function () {
        const x = sig.add(sig.tone(n, fs, shaftHz, sig.accelForVelocity(6, shaftHz)), sig.noise(n, 0.002, 13));
        const r = run(x);
        r.shaft.x1.should.be.approximately(6, 0.3);
        r.findings.should.eql([r.findings.find(f => f.fault === 'unbalance')]);
        r.findings[0].confidence.should.equal('medium');
    });

    it('flags misalignment when 2X is strong', function () {
        const x = sig.add(
            sig.tone(n, fs, shaftHz, sig.accelForVelocity(3, shaftHz)),
            sig.tone(n, fs, 2 * shaftHz, sig.accelForVelocity(5, 2 * shaftHz)),
            sig.noise(n, 0.002, 14)
        );
        const r = run(x);
        r.findings[0].should.containDeep({ fault: 'misalignment', confidence: 'high' });
    });

    it('reports nothing for noise and falls back to nominal speed', function () {
        const r = run(sig.noise(n, 0.02, 15));
        r.findings.should.eql([]);
        r.speed.should.eql({ hz: 25, rpm: 1500, source: 'nominal' });
        r.warnings.should.containEql('no 1X peak found near nominal speed; using nominal');
    });

    it('uses msg rpm and omits bearing and findings when asked', function () {
        const r = analyze(sig.noise(n, 0.02, 16), fs, { rpm: 1200, findings: false, band: [2000, 4000] });
        r.speed.should.eql({ hz: 20, rpm: 1200, source: 'msg' });
        r.should.not.have.property('bearing');
        r.should.not.have.property('findings');
        r.envelope.peaks.length.should.equal(5);
        r.envelope.peaks[0].order.should.be.approximately(r.envelope.peaks[0].frequency / 20, 1e-9);
    });

    it('marks unresolvable bearing frequencies', function () {
        // 1024 samples at 16384 Hz -> 16 Hz bins; FTF ~10 Hz cannot be resolved
        const r = analyze(sig.noise(1024, 0.02, 17), fs, { rpm: rpm, bearing: BEARING_6205, band: [2000, 4000] });
        shouldBeNull(r.bearing.FTF);
        r.warnings.some(w => /FTF .* cannot be resolved/.test(w)).should.be.true();
    });

    it('requires a speed', function () {
        (() => analyze(sig.noise(n, 0.02, 18), fs, {})).should.throw(/shaft speed unknown/);
        (() => analyze(sig.noise(n, 0.02, 18), fs, { rpm: -5 })).should.throw(/rpm/);
    });
});
```

- [ ] **Step 2: Append a `roundDeep` test inside the existing `describe('lib/input', ...)` block of `test/lib/lib_spec.js`** (change its require line to `const { toSamples, resolveSampleRate, roundDeep } = require('../../lib/input');`):

```js
    it('rounds numbers deep inside objects and arrays', function () {
        roundDeep({ a: 1.23456, b: [2.34567, { c: 3.45678 }], d: 'x', e: null }, 2)
            .should.eql({ a: 1.23, b: [2.35, { c: 3.46 }], d: 'x', e: null });
        roundDeep({ a: 1.23456 }, null).should.eql({ a: 1.23456 });
    });
```

- [ ] **Step 3: Run them to verify they fail**

Run: `npx mocha test/lib/diagnose_spec.js test/lib/lib_spec.js`
Expected: FAIL with `Cannot find module '../../lib/diagnose'` and `roundDeep is not a function`

- [ ] **Step 4: Implement `lib/diagnose.js`**

```js
'use strict';

const { spectrum, peaks } = require('./fft');
const { envelopeSpectrum, DEFAULT_BAND } = require('./envelope');
const { NAMES, faultOrders } = require('./bearing');
const { indicator, ratioAt, shaftIndicators } = require('./indicators');
const { estimateShaftHz } = require('./speed');

const FAULTS = { BPFO: 'outer-race', BPFI: 'inner-race', BSF: 'ball', FTF: 'cage' };

function fmt(v) { return Math.round(v * 10) / 10; }

/**
 * Rule-based findings from bearing and shaft indicators, high confidence first.
 */
function findings(result, envSpec, opts = {}) {
    const threshold = opts.threshold == null ? 3 : opts.threshold;
    const shaftMin = opts.shaftMin == null ? 2.8 : opts.shaftMin;
    const out = [];

    for (const name of NAMES) {
        const ind = result.bearing && result.bearing[name];
        // A lone 1x line above threshold is common in noise: require 2x as well.
        if (!ind || ind.harmonics < 2) { continue; }
        let confidence = ind.harmonics >= 3 ? 'high' : 'medium';
        let evidence = name + ' 1x-' + ind.harmonics + 'x' +
            ' above ' + threshold + 'x background (1x ratio ' + fmt(ind.ratio) + 'x)';
        if (name === 'BPFI' && confidence !== 'high') {
            const lo = ratioAt(envSpec, ind.freq - result.speed.hz);
            const hi = ratioAt(envSpec, ind.freq + result.speed.hz);
            if ((lo && lo.ratio >= threshold) || (hi && hi.ratio >= threshold)) {
                confidence = 'high';
                evidence += ' with 1X sidebands';
            }
        }
        out.push({ fault: FAULTS[name], confidence, evidence });
    }

    const { x1, x2, x2_x1 } = result.shaft;
    if (x1 >= shaftMin && x2_x1 < 0.5) {
        out.push({
            fault: 'unbalance',
            confidence: 'medium',
            evidence: '1X dominant (' + fmt(x1) + ' mm/s, 2X/1X ' + fmt(x2_x1) + '); unbalance suspected'
        });
    }
    if (x2 >= shaftMin && x2_x1 >= 0.5) {
        out.push({
            fault: 'misalignment',
            confidence: x2_x1 >= 1.5 ? 'high' : 'medium',
            evidence: '2X ' + fmt(x2) + ' mm/s, 2X/1X ' + fmt(x2_x1)
        });
    }
    return out.sort((a, b) => (a.confidence === b.confidence ? 0 : a.confidence === 'high' ? -1 : 1));
}

/**
 * Full diagnosis of an acceleration waveform.
 *
 * @param {number[]} samples acceleration samples
 * @param {number} sampleRate Hz
 * @param {object} opts
 * @param {'g'|'m/s2'} [opts.unit='g']
 * @param {number} [opts.rpm] measured speed; skips estimation
 * @param {number} [opts.nominalRpm] nameplate speed used for estimation
 * @param {number} [opts.tolerance=0.1] speed search range, fraction of nominal
 * @param {object} [opts.bearing] geometry or orders, see bearing.faultOrders
 * @param {number[]} [opts.band=[500,2000]] envelope band, Hz
 * @param {boolean} [opts.findings=true]
 * @param {number} [opts.threshold=3] background ratio threshold
 * @param {number} [opts.shaftMin=2.8] minimum 1X/2X level for shaft findings, mm/s
 * @param {number} [opts.peaks=5] envelope peaks to report
 */
function analyze(samples, sampleRate, opts = {}) {
    const warnings = [];
    const spec = spectrum(samples, sampleRate, { window: 'hann' });

    let speed;
    if (opts.rpm != null && opts.rpm !== '') {
        const rpm = Number(opts.rpm);
        if (!Number.isFinite(rpm) || rpm <= 0) { throw new RangeError('rpm must be a positive number'); }
        speed = { hz: rpm / 60, source: 'msg' };
    } else if (opts.nominalRpm != null && opts.nominalRpm !== '') {
        const nominal = Number(opts.nominalRpm);
        if (!Number.isFinite(nominal) || nominal <= 0) { throw new RangeError('nominal RPM must be a positive number'); }
        speed = estimateShaftHz(spec, nominal / 60, { tolerance: opts.tolerance, minRatio: opts.threshold });
        if (speed.source === 'nominal') { warnings.push('no 1X peak found near nominal speed; using nominal'); }
    } else {
        throw new RangeError('shaft speed unknown: set nominal RPM on the node or send msg.rpm');
    }

    const env = envelopeSpectrum(samples, sampleRate, { band: opts.band || DEFAULT_BAND });
    warnings.push(...env.warnings);

    const result = {
        speed: { hz: speed.hz, rpm: speed.hz * 60, source: speed.source },
        shaft: shaftIndicators(spec, speed.hz, opts.unit || 'g'),
        envelope: {
            band: env.band,
            peaks: peaks(env, opts.peaks == null ? 5 : opts.peaks).map(p => ({
                frequency: p.frequency,
                order: p.frequency / speed.hz,
                amplitude: p.amplitude
            }))
        }
    };

    if (opts.bearing) {
        const orders = faultOrders(opts.bearing);
        result.bearing = {};
        for (const name of NAMES) {
            if (orders[name] == null) { continue; }
            const freq = orders[name] * speed.hz;
            const ind = indicator(env, freq, { threshold: opts.threshold });
            if (ind === null) {
                result.bearing[name] = null;
                warnings.push(name + ' at ' + fmt(freq) + ' Hz cannot be resolved with this record length or sample rate');
                continue;
            }
            if (ind.truncated) { warnings.push(name + ' harmonics above the envelope spectrum range were skipped'); }
            result.bearing[name] = { order: orders[name], freq, amp: ind.amp, ratio: ind.ratio, harmonics: ind.harmonics };
        }
    }

    if (opts.findings !== false) {
        result.findings = findings(result, env, { threshold: opts.threshold, shaftMin: opts.shaftMin });
    }
    if (warnings.length) { result.warnings = warnings; }
    return result;
}

module.exports = { FAULTS, findings, analyze };
```

- [ ] **Step 5: Add `roundDeep` to `lib/input.js`.** Insert directly above `module.exports`:

```js
/** Round every finite number inside plain objects and arrays (returns a copy). */
function roundDeep(value, digits) {
    if (digits == null) { return value; }
    if (Array.isArray(value)) { return value.map(v => roundDeep(v, digits)); }
    if (value && typeof value === 'object') {
        const out = {};
        for (const key of Object.keys(value)) { out[key] = roundDeep(value[key], digits); }
        return out;
    }
    return round(value, digits);
}
```

and replace the export line with:

```js
module.exports = { toSamples, resolveSampleRate, round, roundDeep };
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx mocha test/lib/diagnose_spec.js test/lib/lib_spec.js` → Expected: all passing (8 in diagnose_spec).
Run: `npm test && npm run lint` → Expected: 58 passing, no lint output.

- [ ] **Step 7: Commit**

```bash
git add lib/diagnose.js lib/input.js test/lib/diagnose_spec.js test/lib/lib_spec.js
git commit -m "Add bearing/shaft finding rules and analyze pipeline"
```

---

### Task 7: `vibration-envelope` node

**Files:**
- Create: `nodes/vibration-envelope.js`, `nodes/vibration-envelope.html`
- Modify: `package.json` (`node-red.nodes`)
- Test: `test/nodes/diagnosis_nodes_spec.js`

- [ ] **Step 1: Write the failing test.** Create `test/nodes/diagnosis_nodes_spec.js` with the full content below. The `vibration-diagnose` block will also fail until Task 8; run only the envelope block in this task.

```js
'use strict';

require('should');
const helper = require('node-red-node-test-helper');
const envelopeNode = require('../../nodes/vibration-envelope.js');
const diagnoseNode = require('../../nodes/vibration-diagnose.js');
const { faultOrders } = require('../../lib/bearing');
const sig = require('../signals');

helper.init(require.resolve('node-red'));

function nextMessage(node) {
    return new Promise(resolve => node.once('input', resolve));
}

function nextError(node) {
    return new Promise(resolve => {
        const orig = node.error;
        node.error = function (err, msg) { node.error = orig; resolve({ err, msg }); };
    });
}

const FS = 16384, N = 16384;
const GEOMETRY = { bearingMode: 'geometry', balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04, contactAngle: 0 };

function outerRaceSignal(seed = 21) {
    const bpfo = faultOrders({ balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04 }).BPFO * 25;
    return sig.add(
        sig.tone(N, FS, 25, sig.accelForVelocity(1, 25)),
        sig.impacts(N, FS, { faultHz: bpfo, amp: 0.5 }),
        sig.noise(N, 0.02, seed)
    );
}

describe('diagnosis nodes', function () {
    before(function (done) { helper.startServer(done); });
    after(function (done) { helper.stopServer(done); });
    afterEach(() => helper.unload());

    describe('vibration-envelope', function () {
        const flow = extra => [
            Object.assign({ id: 'n1', type: 'vibration-envelope', sampleRate: FS, bandLow: 2500, bandHigh: 3500, wires: [['out']] }, extra),
            { id: 'out', type: 'helper' }
        ];
        const am = Array.from({ length: N }, (_, i) => {
            const t = i / FS;
            return (1 + 0.5 * Math.sin(2 * Math.PI * 88 * t)) * Math.sin(2 * Math.PI * 3000 * t);
        });

        it('reports the modulation frequency', async function () {
            await helper.load(envelopeNode, flow({ peaks: 1 }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: am });
            const msg = await p;
            msg.payload.band.should.eql([2500, 3500]);
            msg.payload.peaks[0].frequency.should.be.approximately(88, 1);
            msg.payload.should.not.have.property('warnings');
        });

        it('accepts msg.band and warns when clamped', async function () {
            await helper.load(envelopeNode, flow({}));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: am, band: [2500, 9000] });
            const msg = await p;
            msg.payload.band.should.eql([2500, 8192]);
            msg.payload.warnings[0].should.match(/Nyquist/);
        });

        it('errors on an invalid band', async function () {
            await helper.load(envelopeNode, flow({ bandLow: 3000, bandHigh: 1000 }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: am });
            const { err } = await p;
            String(err).should.match(/lower than/);
        });
    });

    describe('vibration-diagnose', function () {
        const flow = extra => [
            Object.assign({
                id: 'n1', type: 'vibration-diagnose', sampleRate: FS, accelUnit: 'g',
                nominalRpm: 1500, bandLow: 2000, bandHigh: 4000, decimals: 3, wires: [['out']]
            }, GEOMETRY, extra),
            { id: 'out', type: 'helper' }
        ];

        it('diagnoses an outer-race defect', async function () {
            await helper.load(diagnoseNode, flow({}));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: outerRaceSignal() });
            const msg = await p;
            msg.payload.speed.source.should.equal('estimated');
            msg.payload.findings[0].should.containDeep({ fault: 'outer-race', confidence: 'high' });
            msg.payload.bearing.BPFO.order.should.equal(3.585);
        });

        it('uses msg.rpm and msg.bearing overrides', async function () {
            await helper.load(diagnoseNode, flow({ bearingMode: 'none' }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: outerRaceSignal(), rpm: 1500, bearing: { bpfo: 3.585 } });
            const msg = await p;
            msg.payload.speed.source.should.equal('msg');
            Object.keys(msg.payload.bearing).should.eql(['BPFO']);
            msg.payload.findings[0].fault.should.equal('outer-race');
        });

        it('omits findings when switched off', async function () {
            await helper.load(diagnoseNode, flow({ findings: false }));
            const out = helper.getNode('out');
            const p = nextMessage(out);
            helper.getNode('n1').receive({ payload: outerRaceSignal() });
            const msg = await p;
            msg.payload.should.not.have.property('findings');
            msg.payload.should.have.property('bearing');
        });

        it('rejects messages when the bearing settings are invalid', async function () {
            await helper.load(diagnoseNode, flow({ ballDiameter: 50 }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: outerRaceSignal() });
            const { err } = await p;
            String(err).should.match(/smaller than pitchDiameter/);
        });

        it('errors when no speed is available', async function () {
            await helper.load(diagnoseNode, flow({ nominalRpm: '' }));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: outerRaceSignal() });
            const { err } = await p;
            String(err).should.match(/shaft speed unknown/);
        });

        it('rejects an invalid msg.bearing', async function () {
            await helper.load(diagnoseNode, flow({}));
            const n1 = helper.getNode('n1');
            const p = nextError(n1);
            n1.receive({ payload: outerRaceSignal(), bearing: { bpfo: -1 } });
            const { err } = await p;
            String(err).should.match(/bpfo/);
        });
    });
});
```

- [ ] **Step 2: Run the envelope tests to verify they fail**

Run: `npx mocha test/nodes/diagnosis_nodes_spec.js -g vibration-envelope`
Expected: FAIL with `Cannot find module '../../nodes/vibration-envelope.js'`

- [ ] **Step 3: Implement `nodes/vibration-envelope.js`**

```js
'use strict';

const { peaks } = require('../lib/fft');
const { envelopeSpectrum, DEFAULT_BAND } = require('../lib/envelope');
const { toSamples, resolveSampleRate, round } = require('../lib/input');

function num(v, fallback) { return v === '' || v == null ? fallback : Number(v); }

module.exports = function (RED) {
    function VibrationEnvelopeNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;
        const property = config.property || 'payload';
        const output = config.output || 'payload';
        const windowName = config.window || 'hann';
        const peakCount = num(config.peaks, 5);
        const includeSpectrum = config.includeSpectrum === true;
        const maxFrequency = num(config.maxFrequency, null);
        const decimals = num(config.decimals, null);
        const band = [num(config.bandLow, DEFAULT_BAND[0]), num(config.bandHigh, DEFAULT_BAND[1])];

        node.on('input', function (msg, send, done) {
            try {
                const samples = toSamples(RED.util.getMessageProperty(msg, property));
                const sr = resolveSampleRate(msg, config.sampleRate);
                const spec = envelopeSpectrum(samples, sr, { band: Array.isArray(msg.band) ? msg.band : band, window: windowName });
                const r = v => round(v, decimals);

                const result = {
                    sampleRate: sr,
                    window: windowName,
                    nfft: spec.nfft,
                    resolution: spec.resolution,
                    band: spec.band,
                    peaks: peaks(spec, peakCount).map(p => ({ frequency: r(p.frequency), amplitude: r(p.amplitude) }))
                };
                if (includeSpectrum) {
                    let end = spec.frequencies.length;
                    if (maxFrequency != null) {
                        end = spec.frequencies.findIndex(f => f > maxFrequency);
                        if (end === -1) { end = spec.frequencies.length; }
                    }
                    result.frequencies = spec.frequencies.slice(0, end).map(r);
                    result.amplitudes = spec.amplitudes.slice(0, end).map(r);
                }
                if (spec.warnings.length) { result.warnings = spec.warnings; }
                RED.util.setMessageProperty(msg, output, result, true);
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
```

- [ ] **Step 4: Create the editor UI `nodes/vibration-envelope.html`**

```html
<script type="text/javascript">
    RED.nodes.registerType('vibration-envelope', {
        category: 'vibration',
        color: '#9FC5B4',
        defaults: {
            name: { value: '' },
            property: { value: 'payload', required: true },
            output: { value: 'payload', required: true },
            sampleRate: { value: '', validate: function (v) { return v === '' || Number(v) > 0; } },
            bandLow: { value: 500, validate: function (v) { return v !== '' && Number(v) >= 0; } },
            bandHigh: { value: 2000, validate: function (v) { return Number(v) > Number(this.bandLow); } },
            window: { value: 'hann' },
            peaks: { value: 5, validate: function (v) { return Number.isInteger(Number(v)) && Number(v) >= 0; } },
            includeSpectrum: { value: false },
            maxFrequency: { value: '', validate: function (v) { return v === '' || Number(v) > 0; } },
            decimals: { value: '', validate: function (v) { return v === '' || (Number.isInteger(Number(v)) && Number(v) >= 0); } }
        },
        inputs: 1,
        outputs: 1,
        icon: 'font-awesome/fa-signal',
        label: function () { return this.name || 'vibration envelope'; },
        paletteLabel: 'envelope',
        oneditprepare: function () {
            $('#node-input-property').typedInput({ types: ['msg'] });
            $('#node-input-output').typedInput({ types: ['msg'] });
            function toggle() { $('.vibration-spectrum-row').toggle($('#node-input-includeSpectrum').is(':checked')); }
            $('#node-input-includeSpectrum').on('change', toggle);
            toggle();
        }
    });
</script>

<script type="text/html" data-template-name="vibration-envelope">
    <div class="form-row">
        <label for="node-input-name"><i class="fa fa-tag"></i> Name</label>
        <input type="text" id="node-input-name">
    </div>
    <div class="form-row">
        <label for="node-input-property"><i class="fa fa-sign-in"></i> Input</label>
        <input type="text" id="node-input-property">
    </div>
    <div class="form-row">
        <label for="node-input-output"><i class="fa fa-sign-out"></i> Output</label>
        <input type="text" id="node-input-output">
    </div>
    <div class="form-row">
        <label for="node-input-sampleRate"><i class="fa fa-clock-o"></i> Sample rate</label>
        <input type="text" id="node-input-sampleRate" placeholder="Hz (or msg.sampleRate)" style="width:180px;"> Hz
    </div>
    <div class="form-row">
        <label for="node-input-bandLow">Band</label>
        <input type="text" id="node-input-bandLow" style="width:80px;"> –
        <input type="text" id="node-input-bandHigh" style="width:80px;"> Hz
    </div>
    <div class="form-row">
        <label for="node-input-window">Window</label>
        <select id="node-input-window" style="width:180px;">
            <option value="hann">Hann</option>
            <option value="hamming">Hamming</option>
            <option value="blackman">Blackman</option>
            <option value="rectangular">Rectangular</option>
        </select>
    </div>
    <div class="form-row">
        <label for="node-input-peaks">Peaks</label>
        <input type="text" id="node-input-peaks" style="width:70px;">
    </div>
    <div class="form-row">
        <label>&nbsp;</label>
        <input type="checkbox" id="node-input-includeSpectrum" style="width:auto; margin:0 6px 0 0;">
        <label for="node-input-includeSpectrum" style="width:auto;">Include full spectrum</label>
    </div>
    <div class="form-row vibration-spectrum-row">
        <label for="node-input-maxFrequency">Up to</label>
        <input type="text" id="node-input-maxFrequency" placeholder="Nyquist" style="width:120px;"> Hz
    </div>
    <div class="form-row">
        <label for="node-input-decimals">Decimals</label>
        <input type="text" id="node-input-decimals" placeholder="no rounding" style="width:120px;">
    </div>
</script>

<script type="text/html" data-help-name="vibration-envelope">
    <p>Computes the envelope spectrum of a waveform: band-pass around a structural resonance,
       demodulate, then take the amplitude spectrum. Repetitive impacts, such as a ball rolling over a
       bearing defect, show up as peaks at their repetition rate.</p>
    <h3>Inputs</h3>
    <dl class="message-properties">
        <dt>payload <span class="property-type">number[] | TypedArray</span></dt>
        <dd>The waveform samples (the input property is configurable).</dd>
        <dt class="optional">sampleRate <span class="property-type">number</span></dt>
        <dd>Sampling rate in Hz. Overrides the node setting.</dd>
        <dt class="optional">band <span class="property-type">[number, number]</span></dt>
        <dd>Band-pass edges in Hz. Overrides the node setting.</dd>
    </dl>
    <h3>Outputs</h3>
    <dl class="message-properties">
        <dt>payload <span class="property-type">object</span></dt>
        <dd><code>sampleRate, window, nfft, resolution, band, peaks[{frequency, amplitude}]</code>, plus
            <code>frequencies</code> and <code>amplitudes</code> when the full spectrum is included, and
            <code>warnings</code> when the band was clamped to Nyquist.</dd>
    </dl>
    <h3>Details</h3>
    <p>Choose a band that contains a resonance excited by the impacts, typically a few kHz for rolling
       bearings, and well above the running speed and its first harmonics.</p>
</script>
```

- [ ] **Step 5: Register the node in `package.json`** — add to `"node-red".nodes`:

```json
      "vibration-envelope": "nodes/vibration-envelope.js",
```

- [ ] **Step 6: Create a stub `nodes/vibration-diagnose.js`** so the spec file loads (replaced in Task 8):

```js
'use strict';
module.exports = function (RED) {
    RED.nodes.registerType('vibration-diagnose', function (config) { RED.nodes.createNode(this, config); });
};
```

- [ ] **Step 7: Run the envelope tests to verify they pass**

Run: `npx mocha test/nodes/diagnosis_nodes_spec.js -g vibration-envelope` → Expected: 3 passing.

- [ ] **Step 8: Commit** (stub included; Task 8 replaces it)

```bash
git add nodes/vibration-envelope.js nodes/vibration-envelope.html nodes/vibration-diagnose.js package.json test/nodes/diagnosis_nodes_spec.js
git commit -m "Add vibration-envelope node"
```

---

### Task 8: `vibration-diagnose` node

**Files:**
- Modify (replace stub): `nodes/vibration-diagnose.js`
- Create: `nodes/vibration-diagnose.html`
- Modify: `package.json` (`node-red.nodes`)
- Test: `test/nodes/diagnosis_nodes_spec.js` (written in Task 7)

- [ ] **Step 1: Run the diagnose tests to verify they fail against the stub**

Run: `npx mocha test/nodes/diagnosis_nodes_spec.js -g vibration-diagnose`
Expected: FAIL (timeouts: the stub never sends a message or reports an error)

- [ ] **Step 2: Implement `nodes/vibration-diagnose.js`** (replace the whole file)

```js
'use strict';

const { analyze } = require('../lib/diagnose');
const { faultOrders } = require('../lib/bearing');
const { DEFAULT_BAND } = require('../lib/envelope');
const { toSamples, resolveSampleRate, round, roundDeep } = require('../lib/input');

function num(v, fallback) { return v === '' || v == null ? fallback : Number(v); }

/** Bearing object from node settings, or null when mode is 'none'. */
function bearingFromConfig(config) {
    if (config.bearingMode === 'geometry') {
        return {
            balls: num(config.balls, null),
            ballDiameter: num(config.ballDiameter, null),
            pitchDiameter: num(config.pitchDiameter, null),
            contactAngle: num(config.contactAngle, 0)
        };
    }
    if (config.bearingMode === 'orders') {
        return { bpfo: config.bpfo, bpfi: config.bpfi, bsf: config.bsf, ftf: config.ftf };
    }
    return null;
}

/** Throws a RangeError describing the first invalid setting. */
function validateConfig(opts) {
    if (opts.nominalRpm != null && !(opts.nominalRpm > 0)) { throw new RangeError('nominal RPM must be a positive number'); }
    if (!(opts.tolerance > 0 && opts.tolerance <= 0.5)) { throw new RangeError('speed tolerance must be between 0 and 50 %'); }
    const [lo, hi] = opts.band;
    if (!(lo >= 0) || !(lo < hi)) { throw new RangeError('envelope band low must be >= 0 and lower than band high'); }
    if (!(opts.threshold > 1)) { throw new RangeError('threshold must be greater than 1'); }
    if (!(opts.shaftMin >= 0)) { throw new RangeError('shaft minimum level must be zero or more'); }
    if (opts.bearing) { faultOrders(opts.bearing); }
}

const SEVERITY_FILL = { high: 'red', medium: 'yellow' };

module.exports = function (RED) {
    function VibrationDiagnoseNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;
        const property = config.property || 'payload';
        const output = config.output || 'payload';
        const decimals = num(config.decimals, null);
        const opts = {
            unit: config.accelUnit || 'g',
            nominalRpm: num(config.nominalRpm, null),
            tolerance: num(config.tolerance, 10) / 100,
            bearing: bearingFromConfig(config),
            band: [num(config.bandLow, DEFAULT_BAND[0]), num(config.bandHigh, DEFAULT_BAND[1])],
            findings: config.findings !== false,
            threshold: num(config.threshold, 3),
            shaftMin: num(config.shaftMin, 2.8)
        };

        let configError = null;
        try { validateConfig(opts); }
        catch (err) {
            configError = err;
            node.status({ fill: 'red', shape: 'ring', text: err.message });
        }

        node.on('input', function (msg, send, done) {
            if (configError) { done(configError); return; }
            try {
                const samples = toSamples(RED.util.getMessageProperty(msg, property));
                const sr = resolveSampleRate(msg, config.sampleRate);
                const runOpts = Object.assign({}, opts, {
                    rpm: msg.rpm,
                    bearing: msg.bearing != null ? msg.bearing : opts.bearing
                });
                const result = roundDeep(analyze(samples, sr, runOpts), decimals);
                RED.util.setMessageProperty(msg, output, result, true);

                const rpmText = round(result.speed.rpm, 0) + ' rpm';
                if (!result.findings) {
                    node.status({ fill: 'grey', shape: 'ring', text: rpmText });
                } else if (result.findings.length === 0) {
                    node.status({ fill: 'green', shape: 'dot', text: 'OK · ' + rpmText });
                } else {
                    const worst = result.findings[0];
                    node.status({ fill: SEVERITY_FILL[worst.confidence], shape: 'dot', text: worst.fault + ' (' + worst.confidence + ') · ' + rpmText });
                }
                send(msg);
                done();
            } catch (err) {
                node.status({ fill: 'red', shape: 'ring', text: err.message });
                done(err);
            }
        });
    }

    RED.nodes.registerType('vibration-diagnose', VibrationDiagnoseNode);
};
```

- [ ] **Step 3: Create the editor UI `nodes/vibration-diagnose.html`**

```html
<script type="text/javascript">
    (function () {
        function blankOrPositive(v) { return v === '' || v == null || Number(v) > 0; }
        RED.nodes.registerType('vibration-diagnose', {
            category: 'vibration',
            color: '#9FC5B4',
            defaults: {
                name: { value: '' },
                property: { value: 'payload', required: true },
                output: { value: 'payload', required: true },
                sampleRate: { value: '', validate: blankOrPositive },
                accelUnit: { value: 'g' },
                nominalRpm: { value: '', validate: blankOrPositive },
                tolerance: { value: 10, validate: function (v) { return Number(v) > 0 && Number(v) <= 50; } },
                bearingMode: { value: 'none' },
                balls: { value: '', validate: function (v) { return this.bearingMode !== 'geometry' || (Number.isInteger(Number(v)) && Number(v) >= 3); } },
                ballDiameter: { value: '', validate: function (v) { return this.bearingMode !== 'geometry' || Number(v) > 0; } },
                pitchDiameter: { value: '', validate: function (v) { return this.bearingMode !== 'geometry' || Number(v) > Number(this.ballDiameter); } },
                contactAngle: { value: 0, validate: function (v) { return v === '' || (Number(v) >= 0 && Number(v) <= 60); } },
                bpfo: { value: '', validate: blankOrPositive },
                bpfi: { value: '', validate: blankOrPositive },
                bsf: { value: '', validate: blankOrPositive },
                ftf: { value: '', validate: blankOrPositive },
                bandLow: { value: 500, validate: function (v) { return v !== '' && Number(v) >= 0; } },
                bandHigh: { value: 2000, validate: function (v) { return Number(v) > Number(this.bandLow); } },
                findings: { value: true },
                threshold: { value: 3, validate: function (v) { return Number(v) > 1; } },
                shaftMin: { value: 2.8, validate: function (v) { return v !== '' && Number(v) >= 0; } },
                decimals: { value: 3, validate: function (v) { return v === '' || (Number.isInteger(Number(v)) && Number(v) >= 0); } }
            },
            inputs: 1,
            outputs: 1,
            icon: 'font-awesome/fa-stethoscope',
            label: function () { return this.name || 'vibration diagnose'; },
            paletteLabel: 'diagnose',
            oneditprepare: function () {
                $('#node-input-property').typedInput({ types: ['msg'] });
                $('#node-input-output').typedInput({ types: ['msg'] });
                function toggle() {
                    const mode = $('#node-input-bearingMode').val();
                    $('.vibration-geometry-row').toggle(mode === 'geometry');
                    $('.vibration-orders-row').toggle(mode === 'orders');
                    $('.vibration-findings-row').toggle($('#node-input-findings').is(':checked'));
                }
                $('#node-input-bearingMode, #node-input-findings').on('change', toggle);
                toggle();
            }
        });
    })();
</script>

<script type="text/html" data-template-name="vibration-diagnose">
    <div class="form-row">
        <label for="node-input-name"><i class="fa fa-tag"></i> Name</label>
        <input type="text" id="node-input-name">
    </div>
    <div class="form-row">
        <label for="node-input-property"><i class="fa fa-sign-in"></i> Input</label>
        <input type="text" id="node-input-property">
    </div>
    <div class="form-row">
        <label for="node-input-output"><i class="fa fa-sign-out"></i> Output</label>
        <input type="text" id="node-input-output">
    </div>
    <div class="form-row">
        <label for="node-input-sampleRate"><i class="fa fa-clock-o"></i> Sample rate</label>
        <input type="text" id="node-input-sampleRate" placeholder="Hz (or msg.sampleRate)" style="width:180px;"> Hz
    </div>
    <div class="form-row">
        <label for="node-input-accelUnit">Input unit</label>
        <select id="node-input-accelUnit" style="width:180px;">
            <option value="g">g</option>
            <option value="m/s2">m/s²</option>
        </select>
    </div>
    <div class="form-row">
        <label for="node-input-nominalRpm"><i class="fa fa-refresh"></i> Nominal speed</label>
        <input type="text" id="node-input-nominalRpm" placeholder="rpm (or msg.rpm)" style="width:120px;"> rpm
        &plusmn; <input type="text" id="node-input-tolerance" style="width:50px;"> %
    </div>
    <div class="form-row">
        <label for="node-input-bearingMode"><i class="fa fa-circle-o"></i> Bearing</label>
        <select id="node-input-bearingMode" style="width:180px;">
            <option value="none">none</option>
            <option value="geometry">geometry</option>
            <option value="orders">defect orders</option>
        </select>
    </div>
    <div class="form-row vibration-geometry-row">
        <label for="node-input-balls">Balls</label>
        <input type="text" id="node-input-balls" style="width:60px;">
        Contact angle <input type="text" id="node-input-contactAngle" style="width:50px;"> °
    </div>
    <div class="form-row vibration-geometry-row">
        <label for="node-input-ballDiameter">Diameters</label>
        ball <input type="text" id="node-input-ballDiameter" style="width:70px;">
        pitch <input type="text" id="node-input-pitchDiameter" style="width:70px;"> (same unit)
    </div>
    <div class="form-row vibration-orders-row">
        <label for="node-input-bpfo">Orders</label>
        BPFO <input type="text" id="node-input-bpfo" style="width:55px;">
        BPFI <input type="text" id="node-input-bpfi" style="width:55px;">
    </div>
    <div class="form-row vibration-orders-row">
        <label>&nbsp;</label>
        BSF <input type="text" id="node-input-bsf" style="width:55px;">
        FTF <input type="text" id="node-input-ftf" style="width:55px;">
    </div>
    <div class="form-row">
        <label for="node-input-bandLow">Envelope band</label>
        <input type="text" id="node-input-bandLow" style="width:80px;"> –
        <input type="text" id="node-input-bandHigh" style="width:80px;"> Hz
    </div>
    <div class="form-row">
        <label>&nbsp;</label>
        <input type="checkbox" id="node-input-findings" style="width:auto; margin:0 6px 0 0;">
        <label for="node-input-findings" style="width:auto;">Report findings</label>
    </div>
    <div class="form-row vibration-findings-row">
        <label for="node-input-threshold">Thresholds</label>
        <input type="text" id="node-input-threshold" style="width:50px;"> &times; background,
        shaft &ge; <input type="text" id="node-input-shaftMin" style="width:50px;"> mm/s
    </div>
    <div class="form-row">
        <label for="node-input-decimals">Decimals</label>
        <input type="text" id="node-input-decimals" placeholder="no rounding" style="width:120px;">
    </div>
</script>

<script type="text/html" data-help-name="vibration-diagnose">
    <p>Fault-cause indicators from an acceleration waveform: shaft speed, 1X/2X/3X levels, rolling-element
       bearing defect frequencies in the envelope spectrum, and optional rule-based findings.</p>
    <h3>Inputs</h3>
    <dl class="message-properties">
        <dt>payload <span class="property-type">number[] | TypedArray</span></dt>
        <dd>Acceleration samples in g or m/s² (the input property is configurable).</dd>
        <dt class="optional">sampleRate <span class="property-type">number</span></dt>
        <dd>Sampling rate in Hz. Overrides the node setting.</dd>
        <dt class="optional">rpm <span class="property-type">number</span></dt>
        <dd>Measured shaft speed. When present, speed estimation is skipped.</dd>
        <dt class="optional">bearing <span class="property-type">object</span></dt>
        <dd>Overrides the bearing setting: <code>{balls, ballDiameter, pitchDiameter, contactAngle}</code>
            or <code>{bpfo, bpfi, bsf, ftf}</code> (orders, multiples of shaft speed).</dd>
    </dl>
    <h3>Outputs</h3>
    <dl class="message-properties">
        <dt>payload <span class="property-type">object</span></dt>
        <dd>
            <ul>
                <li><code>speed {hz, rpm, source}</code>, source is <code>msg</code>, <code>estimated</code> or <code>nominal</code></li>
                <li><code>shaft {x1, x2, x3, x2_x1}</code> in mm/s RMS</li>
                <li><code>bearing {BPFO, BPFI, BSF, FTF}</code>, each <code>{order, freq, amp, ratio, harmonics}</code> or <code>null</code></li>
                <li><code>envelope {band, peaks[{frequency, order, amplitude}]}</code></li>
                <li><code>findings[{fault, confidence, evidence}]</code> when findings are on</li>
                <li><code>warnings[]</code> when the analysis was degraded</li>
            </ul>
        </dd>
    </dl>
    <h3>Details</h3>
    <p>Without <code>msg.rpm</code>, the node looks for the 1X peak within the tolerance around the nominal
       speed and falls back to nominal (with a warning) when none stands out.</p>
    <p><code>ratio</code> is the amplitude at a frequency divided by the median of its surroundings;
       <code>harmonics</code> counts consecutive multiples whose ratio reaches the threshold. A bearing
       finding needs at least 1x and 2x; three or more harmonics, or inner-race lines with 1X sidebands,
       give high confidence. Unbalance (1X dominant) and misalignment (strong 2X) use the shaft minimum
       level.</p>
    <p>A single sensor axis cannot tell unbalance from other 1X causes, and the default thresholds are
       starting points: tune them against known-good and known-faulty machines on your site. BSF uses the
       1x ball spin convention; some catalogues list twice that value.</p>
</script>
```

- [ ] **Step 4: Register the node in `package.json`** — add to `"node-red".nodes` after the envelope entry:

```json
      "vibration-diagnose": "nodes/vibration-diagnose.js"
```

(keep commas valid: the previous last entry `vibration-zone` and the envelope entry need trailing commas).

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx mocha test/nodes/diagnosis_nodes_spec.js` → Expected: 9 passing.
Run: `npm test && npm run lint` → Expected: 67 passing, no lint output.

- [ ] **Step 6: Commit**

```bash
git add nodes/vibration-diagnose.js nodes/vibration-diagnose.html package.json
git commit -m "Add vibration-diagnose node"
```

---

### Task 9: Example flows

**Files:**
- Create: `examples/bearing-diagnosis.json`
- Modify: `examples/vibration-monitoring.json`

- [ ] **Step 1: Create `examples/bearing-diagnosis.json`**

```json
[
    {
        "id": "b2d1a90000000000",
        "type": "tab",
        "label": "Bearing diagnosis",
        "disabled": false,
        "info": "Simulated pump with a 6205 bearing. Every other message carries an outer-race defect."
    },
    {
        "id": "b2d1a90000000001",
        "type": "inject",
        "z": "b2d1a90000000000",
        "name": "every 5 s",
        "props": [],
        "repeat": "5",
        "once": true,
        "onceDelay": "1",
        "wires": [
            [
                "b2d1a90000000002"
            ]
        ],
        "x": 130,
        "y": 120
    },
    {
        "id": "b2d1a90000000002",
        "type": "function",
        "z": "b2d1a90000000000",
        "name": "simulate pump (g)",
        "func": "// 1500 rpm pump, 6205 bearing. Alternates healthy / outer-race defect every message.\nconst fs = 16384, n = 16384, shaft = 25;\nconst bpfo = 3.585 * shaft;\nconst faulty = (context.get('count') || 0) % 2 === 1;\ncontext.set('count', (context.get('count') || 0) + 1);\nconst wave = new Array(n);\nfor (let i = 0; i < n; i++) {\n    const t = i / fs;\n    wave[i] = 0.004 * Math.sin(2 * Math.PI * shaft * t) + 0.02 * (Math.random() - 0.5);\n}\nif (faulty) {\n    // each ball pass rings a 3 kHz structural resonance\n    for (let s = 0; s < n; s += fs / bpfo) {\n        const s0 = Math.round(s);\n        for (let j = 0; j < 100 && s0 + j < n; j++) {\n            wave[s0 + j] += 0.3 * Math.exp(-800 * j / fs) * Math.sin(2 * Math.PI * 3000 * j / fs);\n        }\n    }\n}\nmsg.topic = faulty ? 'pump-01 (outer-race defect)' : 'pump-01 (healthy)';\nmsg.sampleRate = fs;\nmsg.payload = wave;\nreturn msg;",
        "outputs": 1,
        "wires": [
            [
                "b2d1a90000000003",
                "b2d1a90000000005"
            ]
        ],
        "x": 330,
        "y": 120
    },
    {
        "id": "b2d1a90000000003",
        "type": "vibration-diagnose",
        "z": "b2d1a90000000000",
        "name": "",
        "property": "payload",
        "output": "payload",
        "sampleRate": "",
        "accelUnit": "g",
        "nominalRpm": "1500",
        "tolerance": "10",
        "bearingMode": "geometry",
        "balls": "9",
        "ballDiameter": "7.94",
        "pitchDiameter": "39.04",
        "contactAngle": "0",
        "bpfo": "",
        "bpfi": "",
        "bsf": "",
        "ftf": "",
        "bandLow": "2000",
        "bandHigh": "4000",
        "findings": true,
        "threshold": "3",
        "shaftMin": "2.8",
        "decimals": "3",
        "wires": [
            [
                "b2d1a90000000004"
            ]
        ],
        "x": 560,
        "y": 100
    },
    {
        "id": "b2d1a90000000004",
        "type": "debug",
        "z": "b2d1a90000000000",
        "name": "diagnosis",
        "active": true,
        "tosidebar": true,
        "console": false,
        "complete": "payload",
        "targetType": "msg",
        "wires": [],
        "x": 780,
        "y": 100
    },
    {
        "id": "b2d1a90000000005",
        "type": "vibration-envelope",
        "z": "b2d1a90000000000",
        "name": "",
        "property": "payload",
        "output": "payload",
        "sampleRate": "",
        "bandLow": "2000",
        "bandHigh": "4000",
        "window": "hann",
        "peaks": "5",
        "includeSpectrum": false,
        "maxFrequency": "",
        "decimals": "2",
        "wires": [
            [
                "b2d1a90000000006"
            ]
        ],
        "x": 560,
        "y": 160
    },
    {
        "id": "b2d1a90000000006",
        "type": "debug",
        "z": "b2d1a90000000000",
        "name": "envelope peaks",
        "active": true,
        "tosidebar": true,
        "console": false,
        "complete": "payload.peaks",
        "targetType": "msg",
        "wires": [],
        "x": 790,
        "y": 160
    }
]
```

- [ ] **Step 2: Add a tab to `examples/vibration-monitoring.json`.** Without a `tab` node and `z` on each node, the flow does nothing when used directly as a flow file (Import via the editor still works). Run once:

```bash
node -e "
const fs = require('fs');
const p = 'examples/vibration-monitoring.json';
const flow = JSON.parse(fs.readFileSync(p, 'utf8'));
if (!flow.some(n => n.type === 'tab')) {
  const tab = { id: 'a1f0c0de00000000', type: 'tab', label: 'Vibration monitoring', disabled: false, info: '' };
  fs.writeFileSync(p, JSON.stringify([tab, ...flow.map(n => Object.assign({ id: n.id, type: n.type, z: tab.id }, n))], null, 4) + '\n');
}"
```

- [ ] **Step 3: Verify both examples are well-formed**

Run:
```bash
node -e "for (const f of ['bearing-diagnosis','vibration-monitoring']) { const j = require('./examples/' + f + '.json'); const tab = j.find(n => n.type === 'tab'); console.log(f, !!tab && j.every(n => n.type === 'tab' || n.z === tab.id)); }"
```
Expected: `bearing-diagnosis true` and `vibration-monitoring true`

- [ ] **Step 4: Run the example in Node-RED** (manual smoke test). Create a scratch user dir outside the repo containing `settings.js` = `module.exports = { uiPort: 1881, flowFile: 'flows.json' };`, copy `examples/bearing-diagnosis.json` to `flows.json`, run `npm install <repo path>` inside it, then `node <repo>/node_modules/node-red/red.js --userDir <scratch dir>`. Open http://127.0.0.1:1881 and check the debug sidebar.
Expected: messages alternate between `pump-01 (healthy)` with `findings: []` and `pump-01 (outer-race defect)` with `findings[0] = { fault: 'outer-race', confidence: 'high', ... }`; both new nodes appear in the palette under **vibration**.

- [ ] **Step 5: Commit**

```bash
git add examples/bearing-diagnosis.json examples/vibration-monitoring.json
git commit -m "Add bearing diagnosis example; give example flows a tab"
```

---

### Task 10: Exports, package metadata, README, CHANGELOG

**Files:**
- Modify: `index.js`, `package.json`, `README.md`, `README.ko.md`, `CHANGELOG.md`

- [ ] **Step 1: Export the new modules in `index.js`**

```js
'use strict';

// Programmatic access to the signal-processing helpers used by the nodes.
module.exports = {
    stats: require('./lib/stats'),
    fft: require('./lib/fft'),
    zones: require('./lib/zones'),
    envelope: require('./lib/envelope'),
    bearing: require('./lib/bearing'),
    diagnose: require('./lib/diagnose')
};
```

- [ ] **Step 2: Update `package.json` metadata**

- `description`: `"Node-RED nodes for machine vibration analysis: time-domain features, FFT and envelope spectra, bearing and shaft fault indicators, and configurable severity zones (ISO 10816/20816 presets)"`
- `keywords`: insert `"envelope", "bearing", "fault-diagnosis"` after `"fft"`.

- [ ] **Step 3: README.md** — make these four edits:

(a) Replace the intro diagram block with:

````markdown
```
[accelerometer] → [features] → [zone] → alarm / dashboard / database
                ↘ [fft] → spectrum peaks
                ↘ [diagnose] → bearing / unbalance / misalignment findings
```
````

(b) Insert after the `### zone` section (before `## Example`):

```markdown
### envelope

Envelope spectrum: band-pass around a structural resonance (default 500–2000 Hz), demodulate with a
Hilbert transform, then take the amplitude spectrum. Repetitive impacts, such as rolling elements
passing a bearing defect, appear as peaks at their repetition rate. `msg.band = [low, high]`
overrides the band.

### diagnose

Fault-cause indicators from an acceleration waveform, in one node:

- **Shaft speed**: `msg.rpm` if present, otherwise the 1X peak near the nominal speed (± tolerance),
  falling back to nominal with a warning.
- **Shaft levels**: 1X, 2X, 3X in mm/s RMS and the 2X/1X ratio.
- **Bearing defects**: BPFO, BPFI, BSF and FTF from bearing geometry (balls, ball and pitch diameter,
  contact angle) or catalogue orders, each with its envelope amplitude, ratio to the surrounding
  background and number of consecutive harmonics. `msg.bearing` overrides the setting.
- **Findings** (optional): `outer-race`, `inner-race`, `ball`, `cage` when 1x and 2x of a defect
  frequency stand out (high confidence with 3+ harmonics, or inner-race lines with 1X sidebands);
  `unbalance` when 1X dominates and `misalignment` when 2X is strong.

```js
{
  speed:   { hz: 25.0, rpm: 1500, source: 'estimated' },
  shaft:   { x1: 4.1, x2: 1.6, x3: 0.3, x2_x1: 0.39 },
  bearing: { BPFO: { order: 3.585, freq: 89.6, amp: 0.05, ratio: 355, harmonics: 4 }, ... },
  envelope:{ band: [2000, 4000], peaks: [{ frequency: 90, order: 3.6, amplitude: 0.05 }, ...] },
  findings:[{ fault: 'outer-race', confidence: 'high', evidence: 'BPFO 1x-4x above 3x background (1x ratio 355.3x)' }]
}
```

> **Limits.** Findings are screening aids, not a diagnosis. A single sensor axis cannot tell unbalance
> from other 1X causes; the default thresholds (3x background, 2.8 mm/s) are starting points to tune
> against known-good and known-faulty machines; the envelope band must contain a resonance excited by
> the impacts. BSF uses the 1x ball spin convention; some catalogues list twice that value.
```

(c) Replace the `## Example` section body with:

```markdown
Import **Menu → Import → Examples → node-red-contrib-vibration**:

- **vibration-monitoring** simulates an accelerometer on a pump and runs it through features, fft and zone.
- **bearing-diagnosis** simulates a pump with a 6205 bearing, alternating healthy and outer-race
  defect messages, and runs it through diagnose and envelope.
```

(d) Extend the `## Programmatic use` example:

```js
const { stats, fft, zones, diagnose } = require('node-red-contrib-vibration');

const f = stats.features(samples);
const v = fft.velocityRmsFromAcceleration(samples, 5120, { unit: 'g' });
const zone = zones.classify(v, zones.getClass('iso20816-3-2022', 'group2-rigid').boundaries);
const d = diagnose.analyze(samples, 16384, {
    nominalRpm: 1500,
    bearing: { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04 },
    band: [2000, 4000]
});
```

- [ ] **Step 4: README.ko.md** — the same four edits in Korean:

(a) The same diagram as README.md (a).

(b) Insert after `### zone` (before `## 예제`):

```markdown
### envelope

엔벨로프 스펙트럼을 계산합니다. 구조 공진 주변 대역(기본 500–2000 Hz)으로 대역통과한 뒤 힐버트
변환으로 복조하고, 그 진폭 스펙트럼을 구합니다. 베어링 결함 위를 전동체가 지나갈 때처럼 반복되는
충격은 반복 주기에 해당하는 주파수의 피크로 나타납니다. `msg.band = [low, high]`로 대역을 덮어쓸 수
있습니다.

### diagnose

가속도 파형에서 고장 원인 지표를 한 번에 계산합니다.

- **회전속도**: `msg.rpm`이 있으면 그 값을, 없으면 정격 속도 ±허용범위에서 찾은 1X 피크를 씁니다.
  피크가 뚜렷하지 않으면 정격 속도를 쓰고 경고를 남깁니다.
- **축 성분**: 1X, 2X, 3X 진동 속도(mm/s RMS)와 2X/1X 비율.
- **베어링 결함**: 베어링 형상값(볼 개수, 볼·피치 지름, 접촉각)이나 카탈로그 결함 차수로 BPFO, BPFI,
  BSF, FTF를 계산하고, 각각의 엔벨로프 진폭, 주변 배경 대비 비율, 연속 하모닉 개수를 냅니다.
  `msg.bearing`으로 설정을 덮어쓸 수 있습니다.
- **판정**(선택): 결함 주파수의 1x와 2x가 함께 두드러지면 `outer-race`, `inner-race`, `ball`, `cage`
  (하모닉 3개 이상이거나 내륜 결함에 1X 측대역이 보이면 high), 1X가 우세하면 `unbalance`,
  2X가 크면 `misalignment`.

(출력 예시는 README.md와 같은 코드 블록을 그대로 넣습니다.)

> **한계.** 판정은 선별용 보조 정보이며 진단을 대신하지 않습니다. 센서 축 하나로는 불평형과 다른 1X
> 원인을 구분할 수 없습니다. 기본 문턱값(배경의 3배, 2.8 mm/s)은 출발점이므로 정상 설비와 결함 설비
> 데이터로 현장에 맞게 조정하세요. 엔벨로프 대역은 충격이 가진하는 공진을 포함해야 합니다. BSF는 볼
> 자전 주파수 1배 기준이며, 카탈로그에 따라 2배 값을 싣기도 합니다.
```

(Paste the output example code block from README.md (b) where the parenthetical note says.)

(c) Replace the `## 예제` section body with:

```markdown
**메뉴 → Import → Examples → node-red-contrib-vibration** 에서 가져오세요.

- **vibration-monitoring**: 펌프 가속도계를 모사해 features, fft, zone을 거치는 플로우입니다.
- **bearing-diagnosis**: 6205 베어링이 달린 펌프를 모사해 정상과 외륜 결함 메시지를 번갈아 보내고,
  diagnose와 envelope를 거치는 플로우입니다.
```

(d) The same programmatic example as README.md (d).

- [ ] **Step 5: CHANGELOG.md** — replace `## [Unreleased]` with:

```markdown
## [Unreleased]

## [0.3.0] - 2026-12-15

### Added

- `vibration-envelope` node: band-pass + Hilbert envelope spectrum with peak detection.
- `vibration-diagnose` node: shaft speed estimation near a nominal speed (or `msg.rpm`), 1X/2X/3X
  levels in mm/s, bearing defect indicators (BPFO, BPFI, BSF, FTF) from geometry or orders, and
  optional findings for bearing defects, unbalance and misalignment.
- `lib/envelope`, `lib/bearing`, `lib/diagnose` exported for programmatic use.
- Example flow `bearing-diagnosis`.

### Fixed

- Example flows now include a tab, so they also run when used directly as a flow file.
```

(The release date is the day the tag is pushed; adjust if it differs.)

- [ ] **Step 6: Verify**

Run: `npm test && npm run lint && npm pack --dry-run 2>&1 | grep -E "vibration-(envelope|diagnose)|bearing-diagnosis|lib/(envelope|bearing|indicators|speed|diagnose)"`
Expected: 67 passing; no lint output; the pack listing includes all 4 new node files, the new example and the 5 new lib files (and no `docs/` or `test/` files).

- [ ] **Step 7: Commit**

```bash
git add index.js package.json README.md README.ko.md CHANGELOG.md
git commit -m "Document envelope and diagnose nodes; export new modules"
```

---

### Task 11: Release v0.3.0 (only after the user approves)

- [ ] **Step 1:** Push the branch and open a PR: `git push -u origin feat/fault-diagnosis` then `gh pr create --title "Add envelope and diagnose nodes (v0.3.0)" --body "<summary + test results>"`. Wait for CI (tests on Node 24, lint, audit, pack check) to pass.
- [ ] **Step 2:** After the user merges, bump the version on `main`: `npm version 0.3.0 --no-git-tag-version`, commit `Release 0.3.0`, then tag `v0.3.0` and push the tag. The existing tag-triggered workflow publishes to npm.
- [ ] **Step 3:** Close nothing automatically: issues #1 and #2 belong to later sub-projects (D and B).

---

## Manual validation (not part of CI)

Real recordings are not bundled (the CWRU Bearing Data Center has no explicit redistribution licence). Before announcing the release, optionally run `diagnose.analyze()` on a CWRU outer-race file (12 kHz drive end, 6205 bearing, `bearing: { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04 }`, `rpm` from the file header, `band: [2000, 5000]`) and on one healthy file, and note the findings in the PR. Expect `outer-race` on the faulty file and no bearing finding on the healthy one; if not, record the ratios so the thresholds can be revisited before v0.3.0 is published.
