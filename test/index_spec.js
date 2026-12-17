'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const pkg = require('..');

describe('package entry point', () => {
    it('exports lib/velocity so velocityRms is reachable programmatically', () => {
        assert.equal(typeof pkg.velocity, 'object');
        assert.equal(typeof pkg.velocity.velocityRms, 'function');
    });
});
