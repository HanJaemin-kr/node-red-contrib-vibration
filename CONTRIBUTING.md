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
analytically (for example a sine of known amplitude and frequency).

## Adding or updating a zone preset

Presets live in `lib/zones.js`. A pull request that adds or changes one should:

- name the document and edition, and set `status` to `current`, `withdrawn` or `draft`;
- cite where the boundary values come from (a public article, an instrument manual, a datasheet);
- **not** paste text, tables or figures from the standard itself;
- set `boundaries: null` when no publicly cited values exist, so users enter their own.

If a standard's status has changed, update `status`, `supersededBy` and `STATUS_AS_OF`.

## Commit messages

Short imperative summaries, for example `Add Hamming window to fft node`.
