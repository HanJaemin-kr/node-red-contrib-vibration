'use strict';

require('should');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const FLOWS = [
    ...fs.readdirSync(path.join(root, 'examples')).filter(f => f.endsWith('.json')).map(f => path.join('examples', f)),
    path.join('demo', 'nodered', 'flows.json')
];
const registered = new Set(Object.keys(require('../package.json')['node-red'].nodes));
const CORE = new Set(['tab', 'inject', 'function', 'change', 'debug', 'influxdb', 'influxdb out', 'comment']);

describe('example flows', function () {
    for (const file of FLOWS) {
        describe(file, function () {
            const flow = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
            const tabs = flow.filter(n => n.type === 'tab').map(n => n.id);
            const ids = new Set(flow.map(n => n.id));

            it('has a tab and every node belongs to one (needed for flows.json import)', function () {
                tabs.length.should.be.above(0);
                for (const n of flow.filter(x => x.type !== 'tab')) { tabs.should.containEql(n.z); }
            });

            it('has unique ids and wires only to existing nodes', function () {
                ids.size.should.equal(flow.length);
                for (const n of flow) {
                    for (const out of n.wires || []) { for (const w of out) { ids.has(w).should.be.true(w); } }
                }
            });

            it('uses only known node types', function () {
                for (const n of flow) { (registered.has(n.type) || CORE.has(n.type)).should.be.true(n.type); }
            });

            it('does not contain credentials', function () {
                JSON.stringify(flow).should.not.match(/"credentials"|"token"/);
            });
        });
    }

    it('demo flows_cred.json only references nodes of the demo flow', function () {
        const flow = JSON.parse(fs.readFileSync(path.join(root, 'demo/nodered/flows.json'), 'utf8'));
        const cred = JSON.parse(fs.readFileSync(path.join(root, 'demo/nodered/flows_cred.json'), 'utf8'));
        for (const id of Object.keys(cred)) { flow.some(n => n.id === id).should.be.true(id); }
    });
});

describe('grafana dashboard', function () {
    const dash = JSON.parse(fs.readFileSync(path.join(root, 'grafana/vibration-dashboard.json'), 'utf8'));

    it('has a data source variable and every panel uses it', function () {
        dash.templating.list.some(v => v.name === 'DS_INFLUXDB' && v.type === 'datasource').should.be.true();
        for (const p of dash.panels) { p.datasource.uid.should.equal('${DS_INFLUXDB}'); }
    });

    it('queries only fields the nodes write', function () {
        const { flatDiagnosis, flatFeatures, flatTrend } = require('../lib/format');
        const { Trend } = require('../lib/trend');
        const { analyze } = require('../lib/diagnose');
        const sig = require('./signals');
        const diag = flatDiagnosis(analyze(sig.tone(16384, 16384, 25, 1), 16384, {
            nominalRpm: 1500, bearing: { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04 }
        }));
        const feat = flatFeatures(Object.assign(require('../lib/stats').features(sig.tone(1000, 1000, 50, 1), {}), { velocityRms: 1, velocityBand: [10, 1000] }));
        const history = new Trend();
        history.push(1, 0);
        const fields = { diagnosis: diag, features: feat, trend: flatTrend(history.push(2, 1000)) };
        const text = dash.panels.map(p => p.targets.map(t => t.query).join('\n')).join('\n');
        const wanted = new Set();
        for (const p of dash.panels) {
            const query = p.targets.map(t => t.query).join('\n');
            const measurement = query.match(/r\._measurement == "([^"]+)"/)[1];
            for (const m of query.matchAll(/r\._field == "([^"]+)"/g)) {
                wanted.add(m[1]);
                (m[1] in fields[measurement]).should.be.true(measurement + ' ' + m[1]);
            }
        }
        for (const f of ['ewma', 'slopePerHour']) { wanted.has(f).should.be.true(f); }
        text.should.match(/r\._field =~ \/\^level_\//);
        Object.keys(diag).filter(k => k.startsWith('level_')).length.should.equal(6);
        wanted.size.should.be.above(5);
    });

    for (const file of ['demo/nodered/flows.json', 'examples/influxdb-grafana.json']) {
        it('shows every measurement that ' + file + ' writes, and no other', function () {
            const flow = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
            const written = flow.filter(n => n.type === 'influxdb out').map(n => n.measurement);
            const queries = dash.panels.map(p => p.targets.map(t => t.query).join('\n')).join('\n');
            const shown = new Set(Array.from(queries.matchAll(/r\._measurement == "([^"]+)"/g), m => m[1]));
            written.sort().should.eql(Array.from(shown).sort());
        });
    }
});
