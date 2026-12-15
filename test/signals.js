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
