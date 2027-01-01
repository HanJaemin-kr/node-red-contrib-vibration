'use strict';

require('should');
const helper = require('node-red-node-test-helper');
const functionNode = require('@node-red/nodes/core/function/10-function.js');
const injectNode = require('@node-red/nodes/core/common/20-inject.js');
const commentNode = require('@node-red/nodes/core/common/90-comment.js');
const diagnoseNode = require('../../nodes/vibration-diagnose.js');

helper.init(require.resolve('node-red'));

describe('three-axis diagnosis example', function () {
    before(function (done) { helper.startServer(done); });
    after(function (done) { helper.stopServer(done); });
    afterEach(() => helper.unload());

    it('reports only the simulated x-axis outer-race defect', async function () {
        const flow = require('../../examples/three-axis-diagnosis.json');
        const trigger = flow.find(n => n.type === 'inject');
        const debug = flow.find(n => n.type === 'debug');
        // Observe the same payload that the imported flow sends to Debug.
        const nodes = flow.map(n => n === debug ? { ...n, type: 'helper' } : n);
        await helper.load([injectNode, functionNode, commentNode, diagnoseNode], nodes);
        const output = new Promise(resolve => helper.getNode(debug.id).once('input', resolve));
        helper.getNode(trigger.id).receive({});
        const { payload } = await output;
        Object.keys(payload.axes).should.eql(['x', 'y', 'z']);
        payload.axes.y.findings.should.eql([]);
        payload.axes.z.findings.should.eql([]);
        payload.findings.map(f => [f.axis, f.fault]).should.eql([['x', 'outer-race']]);
    });
});
