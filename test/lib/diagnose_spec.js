'use strict';

require('should');
const { faultOrders } = require('../../lib/bearing');
const { analyze, analyzeAxes } = require('../../lib/diagnose');
const { envelope, envelopeSpectrum } = require('../../lib/envelope');
const { peaks, spectrum } = require('../../lib/fft');
const { indicator } = require('../../lib/indicators');
const sig = require('../signals');

// SKF 6205 deep-groove ball bearing (CWRU drive end).
const BEARING_6205 = { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04, contactAngle: 0 };

function shouldBeNull(v) { (v === null).should.be.true(); }


describe('lib/diagnose analyze', function () {
    const fs = 16384, n = 16384;
    const rpm = 1500, shaftHz = 25;
    const orders = faultOrders(BEARING_6205);

    function run(x, extra, rate = fs) {
        return analyze(x, rate, Object.assign({ unit: 'g', nominalRpm: rpm, bearing: BEARING_6205, band: [2000, 4000] }, extra));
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

    it('detects a ball defect that shows only at even multiples of BSF', function () {
        const x = sig.add(sig.impacts(n, fs, { faultHz: 2 * orders.BSF * shaftHz, amp: 0.5 }), sig.noise(n, 0.02, 21));
        const r = run(x, { rpm });
        r.bearing.BSF.harmonics.should.equal(0);
        const ball = r.findings.find(f => f.fault === 'ball');
        ball.confidence.should.equal('high');
        ball.evidence.should.match(/^BSF 2x, 4x, 6x/);
        r.should.not.have.property('warnings');
    });

    it('does not report shaft harmonics as a ball defect when BSF coincides with 2X', function () {
        const bearing = { balls: 8, ballDiameter: 0.2656, pitchDiameter: 1.122 }; // 6203, BSF 1.994X
        const x = sig.add(sig.impacts(n, fs, { faultHz: shaftHz, amp: 0.5 }), sig.noise(n, 0.02, 22));
        const r = run(x, { rpm, bearing });
        r.bearing.BSF.harmonics.should.be.aboveOrEqual(2);
        r.findings.map(f => f.fault).should.not.containEql('ball');
        r.warnings.join().should.match(/BSF coincides with 2X/);
    });

    it('reports an outer-race defect near a shaft harmonic in a short record', function () {
        // BPFO of a 6203 is 3.05X: 1.7 % from 3X, but within the search window of a 0.25 s record.
        const short = fs / 4;
        const x = sig.add(sig.impacts(short, fs, { faultHz: 3.05 * shaftHz, amp: 0.5 }), sig.noise(short, 0.02, 21));
        const r = run(x, { rpm, bearing: { bpfo: 3.05, bpfi: 4.95 } });
        r.findings.map(f => f.fault).should.containEql('outer-race');
    });

    it('does not report a race defect as a ball defect when 2x BSF falls on it', function () {
        const bearing = { balls: 9, ballDiameter: 1, pitchDiameter: 5.5, contactAngle: 0 };
        const x = sig.add(sig.impacts(n, fs, { faultHz: faultOrders(bearing).BPFI * shaftHz, amp: 0.5 }), sig.noise(n, 0.02, 4));
        run(x, { rpm, bearing }).findings.map(f => f.fault).should.eql(['inner-race']);
    });

    it('takes records of 30 to 45 revolutions from one spectrum by default, and from two blocks with averageShort', function () {
        for (const samples of [30, 36, 42, 44.9].flatMap(r => [0, 1, 2].map(more => 3 * Math.ceil(r / shaftHz * fs / 3) + more))) {
            const x = sig.add(sig.impacts(samples, fs, { faultHz: orders.BPFO * shaftHz, amp: 0.5 }), sig.noise(samples, 0.1, 4));
            const env = envelope(x, fs, { band: [2000, 4000] }).envelope;
            const one = spectrum(env, fs, { window: 'hann' });
            const third = Math.floor(samples / 3);
            const first = spectrum(env.slice(0, 2 * third), fs, { window: 'hann' });
            const second = spectrum(env.slice(third, 3 * third), fs, { window: 'hann' });
            const two = { ...first, amplitudes: first.amplitudes.map((a, i) => Math.sqrt((a ** 2 + second.amplitudes[i] ** 2) / 2)) };
            const shown = r => Object.values(r.bearing).map(({ ratio, harmonics }) => ({ ratio, harmonics }));
            const expected = spec => ['BPFO', 'BPFI', 'BSF', 'FTF'].map(name => {
                const { ratio, harmonics } = indicator(spec, orders[name] * shaftHz);
                return { ratio, harmonics };
            });
            shown(run(x, { rpm })).should.eql(expected(one));
            shown(run(x, { rpm, averageShort: false })).should.eql(expected(one));
            shown(run(x, { rpm, averageShort: true })).should.eql(expected(two));
        }
    });

    it('with averageShort, rarely takes weak cage lines of a record of 30 to 45 revolutions for a defect', function () {
        const rate = 8192;
        const cageFindings = depth => {
            let found = 0;
            for (const revolutions of [36, 42, 44]) {
                const samples = Math.round(revolutions / shaftHz * rate);
                for (let seed = 1; seed <= 10; seed++) {
                    const x = sig.noise(samples, 1, seed).map((v, i) => {
                        const angle = 2 * Math.PI * orders.FTF * shaftHz * i / rate;
                        return v * (1 + depth * Math.cos(angle) + 0.7 * depth * Math.cos(2 * angle));
                    });
                    found += run(x, { rpm, band: [1000, 3000], averageShort: true }, rate).findings.filter(f => f.fault === 'cage').length;
                }
            }
            return found;
        };
        cageFindings(0.05).should.be.belowOrEqual(2);
        cageFindings(0.3).should.equal(30);
    });

    describe('on a 10 s record', function () {
        const long = 10 * fs;

        it('ignores faint unrelated lines near the defect frequencies', function () {
            // Each line is within 1 % of a BPFO multiple, but they are not multiples of one frequency.
            const lines = [0.992, 1.009, 1.008, 0.993].map((k, i) => k * (i + 1) * orders.BPFO * shaftHz);
            const modulated = Array.from({ length: long }, (_, i) => {
                const t = i / fs;
                const m = lines.reduce((s, f) => s + 0.008 * Math.sin(2 * Math.PI * f * t), 1);
                return m * Math.sin(2 * Math.PI * 3000 * t);
            });
            const x = sig.add(modulated, sig.noise(long, 0.3, 5));
            // The lines do stand out in one spectrum of the whole record.
            indicator(envelopeSpectrum(x, fs, { band: [2000, 4000] }), orders.BPFO * shaftHz).harmonics.should.be.aboveOrEqual(2);
            run(x, { rpm }).findings.should.eql([]);
        });

        it('still detects an outer-race defect', function () {
            const x = sig.add(
                sig.impacts(long, fs, { faultHz: orders.BPFO * shaftHz, amp: 0.1 }),
                sig.noise(long, 0.1, 11)
            );
            run(x, { rpm }).findings[0].should.containDeep({ fault: 'outer-race', confidence: 'high' });
        });

        it('takes amplitudes and peaks from the whole record, so they do not depend on the averaging', function () {
            const freq = orders.BPFO * shaftHz;
            const x = sig.add(sig.impacts(long, fs, { faultHz: freq, amp: 0.1 }), sig.noise(long, 0.1, 11));
            const r = run(x, { rpm });
            const whole = envelopeSpectrum(x, fs, { band: [2000, 4000] });
            r.bearing.BPFO.amp.should.equal(indicator(whole, freq).amp);
            r.bearing.BPFO.ratio.should.be.below(indicator(whole, freq).ratio);
            r.envelope.peaks[0].amplitude.should.equal(peaks(whole, 1)[0].amplitude);
        });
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

    const ZERO_OPTS = { nominalRpm: 1500, bearing: BEARING_6205, band: [2000, 4000] };

    it('reports no findings and a warning for a zero signal', function () {
        const r = analyze(new Array(4096).fill(0), fs, ZERO_OPTS);
        r.findings.should.eql([]);
        r.warnings.should.containEql('signal has no energy (flat or constant input)');
    });

    it('reports no findings and a warning for a constant signal', function () {
        const r = analyze(new Array(4096).fill(1), fs, ZERO_OPTS);
        r.findings.should.eql([]);
        r.warnings.should.containEql('signal has no energy (flat or constant input)');
    });

    it('does not report unbalance for a zero signal even with shaftMin 0', function () {
        const r = analyze(new Array(4096).fill(0), fs, Object.assign({ shaftMin: 0 }, ZERO_OPTS));
        r.findings.should.eql([]);
    });

    it('estimates speed independently of the findings threshold', function () {
        // 1X ratio is about 20: well above the speed default of 3, below the threshold of 50
        const x = sig.add(sig.tone(n, fs, shaftHz, sig.accelForVelocity(1, shaftHz)), sig.noise(n, 0.1, 13));
        run(x, { threshold: 50 }).speed.source.should.equal('estimated');
    });

    it('flags misalignment with high confidence when 2X is at least 1.5 times 1X', function () {
        const x = sig.add(
            sig.tone(n, fs, shaftHz, sig.accelForVelocity(2, shaftHz)),
            sig.tone(n, fs, 2 * shaftHz, sig.accelForVelocity(5, 2 * shaftHz)),
            sig.noise(n, 0.002, 19)
        );
        run(x).findings[0].should.containDeep({ fault: 'misalignment', confidence: 'high' });
    });

    it('produces only outer-race for the outer-race test signal', function () {
        const x = sig.add(
            sig.tone(n, fs, shaftHz, sig.accelForVelocity(1, shaftHz)),
            sig.impacts(n, fs, { faultHz: orders.BPFO * shaftHz, amp: 0.5 }),
            sig.noise(n, 0.02, 11)
        );
        run(x).findings.map(f => f.fault).should.eql(['outer-race']);
    });

    describe('velocity and displacement input', function () {
        const outer = () => sig.add(
            sig.tone(n, fs, shaftHz, sig.accelForVelocity(1, shaftHz)),
            sig.impacts(n, fs, { faultHz: orders.BPFO * shaftHz, amp: 0.5 }),
            sig.noise(n, 0.02, 11)
        );
        const vel6 = () => sig.add(sig.tone(n, fs, shaftHz, 6 * Math.SQRT2), sig.noise(n, 0.05, 5));

        it('warns that velocity input is less sensitive for envelope analysis', function () {
            const r = run(outer(), { unit: 'mm/s' });
            r.warnings.should.containEql('envelope analysis on velocity input is less sensitive to bearing impacts; use acceleration if available');
            run(outer(), { unit: 'in/s' }).warnings.join(' ').should.match(/velocity input/);
        });

        it('gives no unit warning without bearing indicators', function () {
            for (const unit of ['mm/s', 'um']) {
                const r = run(vel6(), { unit, bearing: null });
                (r.warnings || []).join(' ').should.not.match(/velocity input|displacement input/);
            }
        });

        it('rejects an unknown unit before analysing', function () {
            (() => analyze(vel6(), fs, { unit: 'xyz', rpm: 1500 })).should.throw(/unit must be/);
        });

        it('finds unbalance from a 6 mm/s RMS 1X velocity tone', function () {
            const r = run(vel6(), { unit: 'mm/s', bearing: null });
            r.shaft.x1.should.be.approximately(6, 0.2);
            r.findings.map(f => f.fault).should.containEql('unbalance');
        });

        it('warns on displacement input and gives no bearing findings', function () {
            const r = run(outer(), { unit: 'um' });
            r.warnings.should.containEql('envelope analysis is not meaningful on displacement input; bearing indicators are not reliable, use acceleration for bearing faults');
            r.should.have.property('bearing');
            r.findings.filter(f => ['outer-race', 'inner-race', 'ball', 'cage'].includes(f.fault)).should.eql([]);
            run(outer(), { unit: 'g' }).findings.map(f => f.fault).should.containEql('outer-race');
        });

        it('still finds unbalance on displacement input', function () {
            const um = 6 * Math.SQRT2 / 1000 / (2 * Math.PI * shaftHz) * 1e6;
            const x = sig.add(sig.tone(n, fs, shaftHz, um), sig.noise(n, 0.05, 6));
            run(x, { unit: 'um' }).findings.map(f => f.fault).should.containEql('unbalance');
        });
    });

    it('does not take a noise peak of a long record for the shaft speed', function () {
        const rate = 2048, long = 20 * rate;
        for (let seed = 1; seed <= 10; seed++) {
            analyze(sig.noise(long, 0.02, seed), rate, { nominalRpm: rpm }).speed.source.should.equal('nominal');
        }
        const x = sig.add(sig.tone(long, rate, 24.7, 0.01), sig.noise(long, 0.02, 1));
        const { speed } = analyze(x, rate, { nominalRpm: rpm });
        speed.source.should.equal('estimated');
        speed.hz.should.be.approximately(24.7, 0.05);
    });

    it('warns when the speed is estimated from a record too short to average', function () {
        const rate = 2048;
        const estimateWarnings = (revolutions, extra) => {
            const samples = Math.round(revolutions / shaftHz * rate);
            const x = sig.add(sig.tone(samples, rate, 24.7, 0.05), sig.noise(samples, 0.02, 1));
            const r = analyze(x, rate, Object.assign({ nominalRpm: rpm }, extra));
            r.speed.source.should.equal(extra ? 'msg' : 'estimated');
            return (r.warnings || []).filter(w => /shaft speed estimated from fewer than 45 revolutions/.test(w)).length;
        };
        estimateWarnings(25).should.equal(1);
        estimateWarnings(44).should.equal(1);
        estimateWarnings(46).should.equal(0);
        estimateWarnings(25, { rpm: 1482 }).should.equal(0);
        run(sig.noise(n, 0.02, 15)).warnings.should.eql(['no 1X peak found near nominal speed; using nominal']);
    });

    describe('analyzeAxes', function () {
        const opts = { nominalRpm: rpm, bearing: BEARING_6205, band: [2000, 4000] };
        const samples = {
            x: sig.add(sig.tone(n, fs, shaftHz, sig.accelForVelocity(6, shaftHz)), sig.noise(n, 0.02, 31)),
            y: sig.add(
                sig.tone(n, fs, shaftHz, sig.accelForVelocity(1, shaftHz)),
                sig.impacts(n, fs, { faultHz: orders.BPFO * shaftHz, amp: 0.5 }),
                sig.noise(n, 0.02, 32)
            ),
            z: sig.add(sig.tone(n, fs, shaftHz, sig.accelForVelocity(1, shaftHz)), sig.noise(n, 0.02, 33))
        };

        it('gives the result of each axis and the findings of all, high confidence first', function () {
            const r = analyzeAxes(samples, fs, opts);
            r.axes.should.eql({ x: analyze(samples.x, fs, opts), y: analyze(samples.y, fs, opts), z: analyze(samples.z, fs, opts) });
            r.findings.map(f => [f.axis, f.fault, f.confidence]).should.eql([['y', 'outer-race', 'high'], ['x', 'unbalance', 'medium']]);
            r.findings[0].evidence.should.equal(r.axes.y.findings[0].evidence);
        });

        it('takes some of the axes and leaves findings out when they are off', function () {
            const r = analyzeAxes({ z: samples.z, y: null }, fs, Object.assign({ findings: false }, opts));
            Object.keys(r).should.eql(['axes']);
            Object.keys(r.axes).should.eql(['z']);
        });

        it('requires an axis', function () {
            (() => analyzeAxes({}, fs, opts)).should.throw(/x, y and z/);
        });

        it('names the axis that cannot be analyzed', function () {
            (() => analyzeAxes({ x: samples.x, y: [1] }, fs, opts)).should.throw(RangeError, { message: 'y: need at least 2 samples' });
        });
    });

    it('requires a speed', function () {
        (() => analyze(sig.noise(n, 0.02, 18), fs, {})).should.throw(/shaft speed unknown/);
        (() => analyze(sig.noise(n, 0.02, 18), fs, { rpm: -5 })).should.throw(/rpm/);
    });
});
