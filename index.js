'use strict';

// Programmatic access to the signal-processing helpers used by the nodes.
module.exports = {
    stats: require('./lib/stats'),
    fft: require('./lib/fft'),
    zones: require('./lib/zones'),
    envelope: require('./lib/envelope'),
    bearing: require('./lib/bearing'),
    diagnose: require('./lib/diagnose'),
    decode: require('./lib/decode'),
    velocity: require('./lib/velocity'),
    trend: require('./lib/trend')
};
