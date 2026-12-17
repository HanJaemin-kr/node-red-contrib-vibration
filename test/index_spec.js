'use strict';

require('should');
const pkg = require('..');

describe('package entry point', function () {
    it('exports lib/velocity so velocityRms is reachable programmatically', function () {
        pkg.velocity.should.be.an.Object();
        pkg.velocity.velocityRms.should.be.a.Function();
    });
});
