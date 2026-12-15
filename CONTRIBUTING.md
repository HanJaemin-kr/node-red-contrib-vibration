# Contributing

Thanks for helping. Bug reports, test signals from real machines and new presets are all useful.

## Development

```sh
npm install
npm run lint
npm test
```

Signal processing lives in `lib/` and has no Node-RED dependency, so it can be unit-tested on its own
(`test/lib`). The nodes in `nodes/` should stay thin wrappers around it (`test/nodes`).

Please add a test with every change. For numerical code, test against a signal whose answer is known
analytically (for example a sine of known amplitude and frequency). `test/signals.js` has deterministic
generators (seeded noise, tones, bearing impact trains) you can reuse.

### Trying your change in Node-RED

Node-RED is a dev dependency, so you can run it against your working copy without a global install.
Use a scratch directory outside the repository as the Node-RED user directory:

```sh
mkdir ../nr-try && cd ../nr-try
echo '{"name":"nr-try","private":true}' > package.json
npm install ../node-red-contrib-vibration          # links your working copy
cp ../node-red-contrib-vibration/examples/bearing-diagnosis.json flows.json
node ../node-red-contrib-vibration/node_modules/node-red/red.js --userDir .
```

Open http://127.0.0.1:1880 and watch the debug sidebar. Restart Node-RED after editing a node.

## Where to start

- Issues labelled [`good first issue`](https://github.com/HanJaemin-kr/node-red-contrib-vibration/labels/good%20first%20issue)
  are small and have a suggested scope.
- Issues labelled [`help wanted`](https://github.com/HanJaemin-kr/node-red-contrib-vibration/labels/help%20wanted)
  are larger pieces of the roadmap.
- Questions and ideas are welcome in [Discussions](https://github.com/HanJaemin-kr/node-red-contrib-vibration/discussions).

Comment on an issue before starting so work is not duplicated. Expect a first reply to issues and pull
requests within about 7 days.

## Contributing measured signals

Real recordings are the most valuable contribution: they show whether the thresholds hold up outside
synthetic tests. Open an issue (or a Discussion) with:

- the waveform as CSV, one sample per line (or one column per axis), with units (g, m/s² or mm/s);
- the sampling rate and the record length;
- the machine: type, running speed (rpm) and how it was measured, sensor position and direction;
- the bearing: designation and, if known, geometry or defect orders with their source;
- the ground truth, if any: what was found when the machine was inspected or repaired;
- the output of the `vibration-diagnose` node for the recording, if you ran it.

Only share data you are allowed to share, and remove site names, asset tags and anything else that
identifies the owner. Say under which licence the data may be used; small, permissively licensed excerpts
may be added to the test suite.

## Contributing bearing data

Bearing defect orders are welcome for common designations (for example 6205, 6206, 6310). For each entry,
give the designation, the geometry (number of balls, ball and pitch diameter, contact angle) or the
defect orders, and a public source such as a manufacturer's online calculator or a published paper.
Do not copy catalogue tables wholesale; cite the values you used.

## Adding or updating a zone preset

Presets live in `lib/zones.js`. A pull request that adds or changes one should:

- name the document and edition, and set `status` to `current`, `withdrawn` or `draft`;
- cite where the boundary values come from (a public article, an instrument manual, a datasheet);
- **not** paste text, tables or figures from the standard itself;
- set `boundaries: null` when no publicly cited values exist, so users enter their own.

If a standard's status has changed, update `status`, `supersededBy` and `STATUS_AS_OF`.

## Commit messages

Short imperative summaries, for example `Add Hamming window to fft node`.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). By taking part you agree to it.
