'use strict';

const should = require('should');
const { Trend, toTimeMs, HOUR_MS } = require('../../lib/trend');
const { noise } = require('../signals');

/** Push `values` with one point every `stepMin` minutes, starting at t0, and return the last result. */
function pushAll(trend, values, stepMin, t0 = 0) {
    let res;
    values.forEach((v, i) => { res = trend.push(v, t0 + i * stepMin * 60000); });
    return res;
}

describe('trend', function () {
    describe('slope', function () {
        it('is exact on a linear ramp', function () {
            // 2 units per hour, one point every 10 minutes for 3 hours
            const ramp = Array.from({ length: 19 }, (_, i) => 5 + 2 * (i * 10 / 60));
            const res = pushAll(new Trend({ maxPoints: 100 }), ramp, 10);
            res.slopePerHour.should.be.approximately(2, 1e-9);
            res.count.should.equal(19);
            res.value.should.be.approximately(11, 1e-9);
        });

        it('is negative for a falling ramp', function () {
            const ramp = Array.from({ length: 10 }, (_, i) => 10 - 0.5 * i);
            pushAll(new Trend(), ramp, 60).slopePerHour.should.be.approximately(-0.5, 1e-9);
        });

        it('is zero for a constant value', function () {
            pushAll(new Trend(), new Array(10).fill(3.2), 30).slopePerHour.should.be.approximately(0, 1e-12);
        });

        it('stays close to the true slope of a noisy ramp', function () {
            // 0.5 per hour for 24 hours, one point every 15 minutes, noise of +-0.2
            const n = 96;
            const eps = noise(n, 0.2, 7);
            const noisy = eps.map((e, i) => 5 + 0.5 * (i * 15 / 60) + e);
            pushAll(new Trend({ maxPoints: 200 }), noisy, 15).slopePerHour.should.be.approximately(0.5, 0.02);
        });

        it('is null until two points with different times are in the window', function () {
            const t = new Trend();
            should(t.push(4, 1000).slopePerHour).equal(null);
            should(t.push(5, 1000).slopePerHour).equal(null);
            t.push(6, 1000 + HOUR_MS).slopePerHour.should.be.a.Number();
        });

        it('uses only the points in the window', function () {
            // flat for 10 points, then rising 1 per hour; a 5 point window sees only the rise
            const values = new Array(10).fill(0).concat(Array.from({ length: 10 }, (_, i) => i + 1));
            const res = pushAll(new Trend({ maxPoints: 5 }), values, 60);
            res.count.should.equal(5);
            res.slopePerHour.should.be.approximately(1, 1e-9);
        });

        it('drops points older than the time window', function () {
            const t = new Trend({ maxPoints: 100, maxAgeMs: 2.5 * HOUR_MS });
            const res = pushAll(t, [1, 2, 3, 4, 5, 6], 60);
            res.count.should.equal(3);
            res.slopePerHour.should.be.approximately(1, 1e-9);
        });

        it('keeps a point exactly at the age limit', function () {
            const t = new Trend({ maxPoints: 100, maxAgeMs: 2 * HOUR_MS });
            pushAll(t, [1, 2, 3, 4], 60).count.should.equal(3);
        });

        it('always keeps the newest point, even when it is older than the age limit alone', function () {
            const t = new Trend({ maxAgeMs: 1000 });
            t.push(1, 0);
            const res = t.push(2, 10 * HOUR_MS);
            res.count.should.equal(1);
            should(res.slopePerHour).equal(null);
        });
    });

    describe('ewma', function () {
        it('starts at the first value', function () {
            new Trend({ alpha: 0.3 }).push(10, 0).ewma.should.equal(10);
        });

        it('follows alpha * value + (1 - alpha) * previous', function () {
            const t = new Trend({ alpha: 0.5 });
            t.push(10, 0);
            t.push(20, 1000).ewma.should.be.approximately(15, 1e-12);
            t.push(20, 2000).ewma.should.be.approximately(17.5, 1e-12);
        });

        it('equals the value when alpha is 1', function () {
            const t = new Trend({ alpha: 1 });
            t.push(10, 0);
            t.push(42, 1000).ewma.should.equal(42);
        });

        it('stays at a constant input', function () {
            const t = new Trend({ alpha: 0.2 });
            let res;
            for (let i = 0; i < 20; i++) { res = t.push(7.5, i * 1000); }
            res.ewma.should.be.approximately(7.5, 1e-12);
        });

        it('covers values that have left the window', function () {
            const t = new Trend({ maxPoints: 2, alpha: 0.5 });
            t.push(0, 0);
            t.push(0, 1000);
            const res = t.push(8, 2000);
            res.count.should.equal(2);
            res.ewma.should.be.approximately(4, 1e-12);
        });
    });

    describe('reset and persistence', function () {
        it('reset forgets the history', function () {
            const t = new Trend();
            pushAll(t, [1, 2, 3], 10);
            t.reset();
            const res = t.push(9, 0);
            res.count.should.equal(1);
            res.ewma.should.equal(9);
            should(res.slopePerHour).equal(null);
        });

        it('continues the same after toJSON and fromJSON', function () {
            const opts = { maxPoints: 20, alpha: 0.3 };
            const a = new Trend(opts);
            const values = Array.from({ length: 30 }, (_, i) => Math.sin(i) + i * 0.1);
            pushAll(a, values.slice(0, 15), 10);
            const b = Trend.fromJSON(JSON.parse(JSON.stringify(a.toJSON())), opts);
            const next = [values[15], values[16]];
            let ra, rb;
            next.forEach((v, i) => {
                const time = (15 + i) * 10 * 60000;
                ra = a.push(v, time);
                rb = b.push(v, time);
            });
            rb.should.eql(ra);
        });

        it('gives an empty trend for malformed data', function () {
            for (const bad of [null, {}, { times: [1, 2], values: [1] }, { times: [2, 1], values: [1, 2], ewma: 1 }, { times: [1], values: ['x'], ewma: 1 }]) {
                Trend.fromJSON(bad).push(1, 0).count.should.equal(1);
            }
        });

        it('keeps only the newest points when the window got smaller', function () {
            const a = new Trend({ maxPoints: 10 });
            pushAll(a, [1, 2, 3, 4, 5, 6], 60);
            const b = Trend.fromJSON(a.toJSON(), { maxPoints: 3 });
            b.times.length.should.equal(3);
            b.values.should.eql([4, 5, 6]);
        });
    });

    describe('validation', function () {
        it('rejects values that are not finite numbers', function () {
            const t = new Trend();
            for (const bad of [NaN, Infinity, '3', null, undefined]) {
                (() => t.push(bad, 0)).should.throw(TypeError, /finite number/);
            }
        });

        it('rejects a time that is not a finite number', function () {
            (() => new Trend().push(1, NaN)).should.throw(TypeError, /time/);
        });

        it('rejects a time earlier than the previous one', function () {
            const t = new Trend();
            t.push(1, 5000);
            (() => t.push(2, 4000)).should.throw(RangeError, /earlier/);
        });

        it('rejects bad options', function () {
            (() => new Trend({ maxPoints: 1 })).should.throw(RangeError, /maxPoints/);
            (() => new Trend({ maxPoints: 2.5 })).should.throw(RangeError, /maxPoints/);
            (() => new Trend({ maxPoints: 1e9 })).should.throw(RangeError, /maxPoints/);
            (() => new Trend({ maxAgeMs: -1 })).should.throw(RangeError, /maxAgeMs/);
            (() => new Trend({ alpha: 0 })).should.throw(RangeError, /alpha/);
            (() => new Trend({ alpha: 1.5 })).should.throw(RangeError, /alpha/);
        });
    });

    describe('toTimeMs', function () {
        it('accepts numbers, dates and date strings', function () {
            toTimeMs(1500).should.equal(1500);
            toTimeMs(new Date(2000)).should.equal(2000);
            toTimeMs('2026-12-17T00:00:00Z').should.equal(Date.UTC(2026, 11, 17));
        });

        it('returns null for anything else', function () {
            for (const bad of [undefined, null, NaN, '', 'not a date', {}, new Date(NaN)]) {
                should(toTimeMs(bad)).equal(null);
            }
        });
    });
});
