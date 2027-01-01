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
  With several columns, choose one by name or number: `--column x`. A unique header name takes
  precedence over a number. To select a physical column even when a different header is numeric,
  use `--column-index 2` (one-based, instead of `--column`).
- MATLAB `.mat` files work too (v5 to v7, not v7.3): `--column` is the variable name (`bearing.gs` for a
  struct field), and may contain one `*`.

The report lists the findings and in how many one-second segments each appeared. See `--help` for the other options.

## A public dataset

```sh
node bench/run.js bench/datasets/cwru.json --download
```

This downloads the recordings into `bench/data/`, which git ignores, and compares the findings with the known faults.
Later runs work offline. Each recording is compared with the SHA-256 checksum in the dataset file. If one differs, delete that file
and download it again, or keep the datasets apart with `--data`. Use a data directory that only you can write to.

| Dataset | Recordings | Download | Licence |
|---|---|---|---|
| `cwru.json`: [CWRU](https://engineering.case.edu/bearingdatacenter), drive end | 64 | 187 MB | none stated |
| `cwru-fan-end.json`: same rig, fan end | 49 | 159 MB | none stated |
| `mfpt.json`: [MFPT test rig](https://github.com/mathworks/RollingElementBearingFaultDiagnosis-Data) | 20 | 42 MB | CC BY-NC-SA 4.0 |
| `upm-spherical.json`: [UPM spherical roller bearing](https://zenodo.org/records/8241764) | 15 | 700 MB, slow server | CC BY 4.0 |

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
- For an explicit one-based text column position in a dataset, set `columnIndex` instead of `column`.
- `column` and `band` (`[low, high]` or `"auto"`) can also be set per record or in `defaults`.
- `file` may point outside the folder of the JSON file, unless the record has a `url`.
- `url` (https) makes a record downloadable with `--download`.
- `sha256` stops the run when the file is not this exact recording. Add it to every record with a `url` (`sha256sum *.mat`
  lists the values): without it, any file of that name is used.

To share a public dataset, add its JSON to `bench/datasets/` with a link to the source and its licence. Do not commit
recordings unless their licence allows it.

## Results

One-second segments. A finding counts for a recording when it appears in more than half of its segments. Each cell is
the default 500-2000 Hz envelope band, then `--band auto`. Full reports are in [results/](results/).

| True fault | CWRU drive end | CWRU fan end | MFPT | UPM |
|---|---|---|---|---|
| Outer race | 22/28, auto 23/28 | 11/21, auto 14/21 | 10/10, auto 10/10 | 4/4, auto 2/4 |
| Inner race | 8/16, auto 12/16 | 7/12, auto 12/12 | 7/7, auto 7/7 | 4/4, auto 4/4 |
| Ball or roller | 4/16, auto 4/16 | 0/12, auto 0/12 | - | 0/4, auto 0/4 |
| Healthy, false alarm | 0/4, auto 0/4 | 1/4, auto 0/4 | 0/3, auto 0/3 | 0/3, auto 0/3 |

The rules were tuned on CWRU. MFPT was only used to confirm the automatic band, and UPM was scored after the
rules were fixed, so those two columns say more about an unknown machine. For UPM the stated speed is given as measured, for the
reason below.

## Limits of these results

**What the diagnosis gets wrong**

- **Ball and roller faults are mostly missed**: 4 of 32. On the CWRU drive end only the 0.028" faults show clear lines, at
  2x and 4x BSF. On the fan end BSF of the 6203 is 1.99 times the shaft speed, which one vibration signal cannot tell from
  a shaft harmonic, so the finding is withheld with a warning. Some are reported as another fault: with 5 s segments all
  4 UPM roller faults come out as `cage`.
- **No envelope band suits every machine.** `auto` finds more on CWRU but loses 2 of 4 outer-race faults on UPM, so it is not
  the default. Try both on a machine whose condition you know.
- **The estimated speed can be wrong in records shorter than 45 shaft revolutions.** Without a clear 1X peak the estimate may
  lock on an unrelated line within 10% of the nominal speed. On UPM with 5 s segments (42 revolutions) this cuts inner-race faults
  from 4/4 to 1/4. Longer records are averaged first, and 10 s segments find 4/4. Send a measured `msg.rpm` when you can.
- **A longer record does not find more.** Averaging removed most false findings in long records, but also findings of weak faults:
  with 10 s segments and the default band, 8 of 16 CWRU drive-end inner-race faults are found, as with 1 s. Version 0.4.0 found
  all 16, but also gave a finding on 3 of 4 healthy recordings.
- **A nominal speed 1.5% off already costs findings** when no 1X peak is found, because defect lines are searched within 1%.
  The `using nominal` warning marks these results.
- **The result depends on record length.** With 5 s segments and the default band, 2 of 3 healthy UPM recordings get a `cage`
  finding (none with 1 s or 10 s). On the CWRU fan end, `auto` raises 1 false alarm in 4 with 5 s and 10 s, none with 1 s.
- **Averaging segments of 30 to 45 shaft revolutions trades false alarms for missed faults**, so it is off unless you add
  `--average-short`. With 5 s segments no healthy UPM recording gets a finding then, and no race fault is lost. On the CWRU fan end
  it finds 5 of 12 inner-race faults instead of 9 with 1.45 s segments, and 5 instead of 6 with 1.25 s.

**What the datasets cannot show**

- **False alarm rate.** There are 10 healthy recordings from 3 rigs (the 4 from CWRU are seen by two sensors). Even no
  alarm at all in 10 would be compatible with a true rate of up to 26% (95% confidence).
- **Independent cases.** Many recordings are the same damaged bearing at another load: the 16 drive-end inner-race recordings
  come from 4 fault sizes. The percentages are less certain than the counts suggest.
- **Natural damage.** The CWRU and UPM faults were machined into good bearings on test rigs. Wear, lubrication problems and the noise
  of real pumps, fans and gearboxes are not covered.
- **Fair comparison within CWRU.** Healthy recordings are sampled at 48 kHz, faulty ones at 12 kHz. An automatic band without
  an upper limit chose 22.5-23.5 kHz for a healthy one, where no faulty recording has data, and looked better than it was. It
  now stops at 10 kHz.
- **Other findings.** No recording is labelled `cage`, `unbalance` or `misalignment`, so these are not tested at all, nor are
  changing speed, speeds below 500 rpm, and velocity or displacement input.

The [University of Ottawa dataset](https://data.mendeley.com/datasets/y2px5tg92h/5) (CC BY 4.0) would help with the first and last
point: 20 healthy bearings and cage faults. Its site does not allow scripted downloads, so it has to be fetched in a browser.

Tuning on a dataset and then quoting the score on the same dataset overstates the result. Check a changed setting on
recordings that were not used to choose it.
