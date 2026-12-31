'use strict';

require('should');
const helper = require('node-red-node-test-helper');
const trendNode = require('../../nodes/vibration-trend.js');

helper.init(require.resolve('node-red'));

const HOUR = 3600000;

// Resolve with the next `count` messages on the helper node.
function nextMessages(node, count) {
    return new Promise(resolve => {
        const got = [];
        node.on('input', function handler(msg) {
            got.push(msg);
            if (got.length === count) { node.removeListener('input', handler); resolve(got); }
        });
    });
}

function nextError(node) {
    return new Promise(resolve => {
        const orig = node.error;
        node.error = function (err, msg) { node.error = orig; resolve({ err, msg }); };
    });
}

describe('vibration-trend', function () {
    before(function (done) { helper.startServer(done); });
    after(function (done) { helper.stopServer(done); });
    afterEach(() => helper.unload());

    const flow = extra => [
        Object.assign({ id: 'n1', type: 'vibration-trend', wires: [['out']] }, extra),
        { id: 'out', type: 'helper' }
    ];

    it('outputs value, ewma, slope per hour and count', async function () {
        await helper.load(trendNode, flow({ alpha: 0.5 }));
        const p = nextMessages(helper.getNode('out'), 3);
        const n1 = helper.getNode('n1');
        n1.receive({ payload: 10, timestamp: 0 });
        n1.receive({ payload: 20, timestamp: HOUR });
        n1.receive({ payload: 30, timestamp: 2 * HOUR });
        const msgs = await p;
        msgs[0].payload.should.eql({ value: 10, ewma: 10, slopePerHour: null, count: 1 });
        msgs[2].payload.value.should.equal(30);
        msgs[2].payload.ewma.should.be.approximately(22.5, 1e-9);
        msgs[2].payload.slopePerHour.should.be.approximately(10, 1e-9);
        msgs[2].payload.count.should.equal(3);
    });

    it('keeps a separate trend for each msg.topic', async function () {
        await helper.load(trendNode, flow({}));
        const p = nextMessages(helper.getNode('out'), 3);
        const n1 = helper.getNode('n1');
        n1.receive({ topic: 'pump', payload: 1, timestamp: 0 });
        n1.receive({ topic: 'fan', payload: 100, timestamp: 0 });
        n1.receive({ topic: 'pump', payload: 3, timestamp: HOUR });
        const msgs = await p;
        msgs[1].payload.count.should.equal(1);
        msgs[2].topic.should.equal('pump');
        msgs[2].payload.count.should.equal(2);
        msgs[2].payload.slopePerHour.should.be.approximately(2, 1e-9);
    });

    it('counts only topics with an accepted sample and keeps their history after a rejection', async function () {
        await helper.load(trendNode, flow({}));
        const n1 = helper.getNode('n1');
        const out = helper.getNode('out');
        async function sample(topic, payload, timestamp) {
            const pending = nextMessages(out, 1);
            n1.receive({ topic, payload, timestamp });
            const [msg] = await pending;
            return msg;
        }

        async function rejectSample(topic, timestamp) {
            const pending = nextError(n1);
            n1.receive({ topic, payload: 'N/A', timestamp });
            const { err } = await pending;
            String(err).should.match(/finite number/);
        }

        const first = await sample('pump-1', 1, 0);
        first.payload.count.should.equal(1);
        for (let i = 0; i < 999; i++) {
            await rejectSample('invalid-' + i, 0);
        }
        const second = await sample('pump-2', 1, 0);
        second.payload.count.should.equal(1);

        await rejectSample('pump-1', HOUR);
        const resumed = await sample('pump-1', 3, HOUR);
        resumed.payload.count.should.equal(2);
        resumed.payload.slopePerHour.should.be.approximately(2, 1e-9);
    });

    it('reads and writes configurable properties and accepts numeric strings', async function () {
        await helper.load(trendNode, flow({ property: 'data.velocityRms', output: 'trend' }));
        const p = nextMessages(helper.getNode('out'), 1);
        helper.getNode('n1').receive({ payload: 'keep', data: { velocityRms: '2.5' }, timestamp: 0 });
        const [msg] = await p;
        msg.payload.should.equal('keep');
        msg.trend.value.should.equal(2.5);
    });

    it('forgets the history of a topic on msg.reset', async function () {
        await helper.load(trendNode, flow({}));
        const p = nextMessages(helper.getNode('out'), 3);
        const n1 = helper.getNode('n1');
        n1.receive({ payload: 1, timestamp: 0 });
        n1.receive({ payload: 2, timestamp: HOUR });
        n1.receive({ reset: true });
        n1.receive({ payload: 5, timestamp: 2 * HOUR });
        const msgs = await p;
        msgs[2].payload.should.eql({ value: 5, ewma: 5, slopePerHour: null, count: 1 });
    });

    it('limits the window to a number of samples', async function () {
        await helper.load(trendNode, flow({ windowUnit: 'samples', windowSize: 2 }));
        const p = nextMessages(helper.getNode('out'), 3);
        const n1 = helper.getNode('n1');
        n1.receive({ payload: 0, timestamp: 0 });
        n1.receive({ payload: 0, timestamp: HOUR });
        n1.receive({ payload: 4, timestamp: 2 * HOUR });
        const msgs = await p;
        msgs[2].payload.count.should.equal(2);
        msgs[2].payload.slopePerHour.should.be.approximately(4, 1e-9);
    });

    it('limits the window to a time span', async function () {
        await helper.load(trendNode, flow({ windowUnit: 'minutes', windowSize: 90 }));
        const p = nextMessages(helper.getNode('out'), 3);
        const n1 = helper.getNode('n1');
        n1.receive({ payload: 1, timestamp: 0 });
        n1.receive({ payload: 2, timestamp: HOUR });
        n1.receive({ payload: 3, timestamp: 2 * HOUR });
        const msgs = await p;
        msgs[2].payload.count.should.equal(2);
    });

    it('uses the current time when there is no msg.timestamp', async function () {
        await helper.load(trendNode, flow({}));
        const p = nextMessages(helper.getNode('out'), 1);
        helper.getNode('n1').receive({ payload: 3 });
        const [msg] = await p;
        msg.payload.count.should.equal(1);
    });

    it('rounds the output to the configured decimals', async function () {
        await helper.load(trendNode, flow({ decimals: 2, alpha: 1 }));
        const p = nextMessages(helper.getNode('out'), 1);
        helper.getNode('n1').receive({ payload: 1 / 3, timestamp: 0 });
        const [msg] = await p;
        msg.payload.value.should.equal(0.33);
        msg.payload.ewma.should.equal(0.33);
    });

    it('keeps the history in the node context when persistence is on', async function () {
        await helper.load(trendNode, flow({ persist: true }));
        const p = nextMessages(helper.getNode('out'), 2);
        const n1 = helper.getNode('n1');
        n1.receive({ topic: 'pump', payload: 1, timestamp: 0 });
        n1.receive({ topic: 'pump', payload: 2, timestamp: HOUR });
        await p;
        const saved = n1.context().get('trend');
        saved.pump.times.should.eql([0, HOUR]);
        saved.pump.values.should.eql([1, 2]);
    });

    it('persists and restores a topic named __proto__', async function () {
        await helper.load(trendNode, flow({ persist: true }));
        let p = nextMessages(helper.getNode('out'), 2);
        let n1 = helper.getNode('n1');
        n1.receive({ topic: '__proto__', payload: 1, timestamp: 0 });
        n1.receive({ topic: '__proto__', payload: 2, timestamp: HOUR });
        await p;
        const saved = n1.context().get('trend');
        Object.prototype.hasOwnProperty.call(saved, '__proto__').should.equal(true);
        Object.getOwnPropertyDescriptor(saved, '__proto__').value.values.should.eql([1, 2]);
    });

    it('restores a topic named __proto__ from the node context', async function () {
        // What a persistent context store returns after a restart: JSON parsing makes "__proto__" an own key.
        const stored = JSON.parse('{"__proto__":{"times":[0,3600000],"values":[1,2],"ewma":1.2}}');
        const seeded = function (RED) {
            const wrapped = Object.create(RED);
            wrapped.nodes = Object.create(RED.nodes);
            wrapped.nodes.createNode = function (node, config) {
                RED.nodes.createNode(node, config);
                node.context = () => ({ get: (key, cb) => cb(null, stored), set: (key, value, cb) => cb && cb(null) });
            };
            trendNode(wrapped);
        };
        await helper.load(seeded, flow({ persist: true }));
        const p = nextMessages(helper.getNode('out'), 1);
        helper.getNode('n1').receive({ topic: '__proto__', payload: 3, timestamp: 2 * HOUR });
        const [msg] = await p;
        msg.payload.count.should.equal(3);
    });

    it('reports an error for a value that is not a number', async function () {
        await helper.load(trendNode, flow({}));
        const n1 = helper.getNode('n1');
        const p = nextError(n1);
        n1.receive({ payload: 'abc', timestamp: 0 });
        const { err } = await p;
        String(err).should.match(/finite number/);
    });

    it('reports an error for a timestamp that is not a time', async function () {
        await helper.load(trendNode, flow({}));
        const n1 = helper.getNode('n1');
        const p = nextError(n1);
        n1.receive({ payload: 1, timestamp: 'not a date' });
        const { err } = await p;
        String(err).should.match(/timestamp/);
    });

    it('reports an error for a timestamp earlier than the previous one', async function () {
        await helper.load(trendNode, flow({}));
        const n1 = helper.getNode('n1');
        n1.receive({ payload: 1, timestamp: HOUR });
        const p = nextError(n1);
        n1.receive({ payload: 2, timestamp: 0 });
        const { err } = await p;
        String(err).should.match(/earlier/);
    });

    it('reports an error for an invalid smoothing factor', async function () {
        await helper.load(trendNode, flow({ alpha: 5 }));
        const n1 = helper.getNode('n1');
        const p = nextError(n1);
        n1.receive({ payload: 1, timestamp: 0 });
        const { err } = await p;
        String(err).should.match(/alpha/);
    });
});
