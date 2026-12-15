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
