# Run the diagnosis on real recordings

Feed `vibration-diagnose` your own recordings or a public dataset, without setting up a flow. It needs a clone of
this repository and Node.js; there is nothing to install. The nodes' own code does the analysis, with the nodes' defaults.

## One recording

```sh
node bench/run.js pump.csv --rate 12800 --rpm 1480 --bearing 9,7.94,39.04
```

- `--rate` is the sampling rate in Hz. `--rpm` is the measured speed; with only a nameplate speed, use `--nominal`.
- `--bearing` is the number of balls, ball diameter, pitch diameter and, optionally, contact angle.
- `--unit` is the unit of the samples: `g` (default), `m/s2`, `mm/s`, `in/s`, `um` or `mil`.
- Text files hold one sample per line, separated by commas, semicolons, tabs or spaces, with or without a header.
  With several columns, choose one by name or number: `--column x`.
- MATLAB `.mat` files work too (v5 to v7, not v7.3): `--column` is the variable name, and may contain one `*`.

The report lists the findings and in how many one-second segments each appeared. See `--help` for the other options.

## A public dataset

```sh
node bench/run.js bench/datasets/cwru.json --download
```

This downloads 64 recordings (187 MB) from the
[CWRU Bearing Data Center](https://engineering.case.edu/bearingdatacenter) into `bench/data/`, which git ignores, and
compares the findings with the known faults. Later runs work offline.

## Your own dataset

Describe the recordings in a JSON file next to them. `defaults` apply to every record that does not say otherwise.

```json
{
  "name": "Pump hall, spring survey",
  "defaults": {
    "sampleRate": 12800,
    "unit": "g",
    "bearing": { "balls": 9, "ballDiameter": 7.94, "pitchDiameter": 39.04 }
  },
  "records": [
    { "file": "pump1.csv", "rpm": 1480, "fault": "none" },
    { "file": "pump2.csv", "rpm": 1475, "fault": "outer-race" },
    { "file": "pump3.csv", "nominalRpm": 1500 }
  ]
}
```

```sh
node bench/run.js my-data/dataset.json
```

- `fault` is what was really found: `none`, `outer-race`, `inner-race`, `ball`, `cage`, `unbalance` or `misalignment`.
  Leave it out when unknown: the findings are listed but not scored.
- `column` and `band` can also be set per record or in `defaults`.
- `url` (https) makes a record downloadable with `--download`.

To share a public dataset, add its JSON to `bench/datasets/` with a link to the source and its licence. Do not commit
recordings unless their licence allows it.

## Results with the default settings

CWRU, drive end, 12 kHz ([full report](results/cwru.md)):

| True fault | Recordings detected |
|---|---|
| Outer race | 22/28 (79%) |
| Inner race | 8/16 (50%) |
| Ball | 0/16 (0%) |
| Healthy, false alarm | 0/4 (0%) |

A finding counts for a recording when it appears in more than half of its one-second segments. This is one test rig
with seeded faults and only four healthy recordings, so it says little about the false alarm rate on real machines.

What the misses and a few runs with other settings point to:

- **Envelope band.** The default 500-2000 Hz misses faults on this rig that a wider band finds: with `--band 500,5900`,
  inner race goes from 8 to 12 of 16. In return, 4 of 16 ball-fault recordings are reported as another fault.
- **Ball faults.** With the 0.028" ball fault, lines stand out at 2x and 4x BSF but not at 1x, and the rule requires 1x.
  The smaller ball faults show no clear line at all.
- **Longer records raise false alarms.** With `--seconds 5`, 2 of 4 healthy recordings get a finding. The peaks taken as
  harmonics are unrelated lines that each fall inside the search window; the rule does not check that they are multiples
  of one frequency.

Tuning on a dataset and then quoting the score on the same dataset overstates the result. Check a changed setting on
recordings that were not used to choose it.
