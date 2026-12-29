# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `bench/`: run the diagnosis on your own CSV or MATLAB recordings, or score it on a public dataset (CWRU drive end and fan
  end, MFPT and UPM included as download lists). In the repository only, not in the npm package.
- `vibration-envelope` and `vibration-diagnose`: `msg.band = 'auto'` chooses the most impulsive band between 500 Hz and 10 kHz for each
  message, also as the `band` option of `envelope.envelope`, `envelope.envelopeSpectrum` and `diagnose.analyze`. The default band stays 500-2000 Hz.
- Grafana dashboard: two panels with the moving average and the slope of the velocity RMS from the `trend` node. The Docker demo and
  the **influxdb-grafana** example write them to the measurement `trend`; for your own flow, see `grafana/README.md`.

- `vibration-diagnose`: a sensor with several axes can send `{ x: [...], y: [...], z: [...] }`. The output is `{ axes, findings }`, with the
  result of each axis and the findings of all, each with its `axis`. The flat format puts the axis before the field, such as
  `x_BPFO_ratio`. `diagnose.analyzeAxes` does the same in code.

- Optional `window` for `fft.bandRms`, `fft.velocityRmsFromAcceleration` and `velocity.velocityRms`. For steady vibration,
  `'hann'` can improve velocity RMS estimates when the record covers about 10 or more cycles of the lowest frequency
  of interest and the tones are well inside the band. The default stays `'rectangular'`.

- `vibration-features`, `vibration-fft`, `vibration-envelope` and `vibration-diagnose`: **Document (MongoDB)** format, one document
  `{ ts, topic, meta, <node>: result }` per result for `insertOne`, also into a time series collection. fft and envelope can add
  the spectrum with a limited number of bins. Example flow `mongodb`; the README has the collection and index setup.

### Fixed

- `vibration-diagnose`: a shaft speed estimated from a record under about 45 revolutions now adds a warning. Such a record is
  too short to average, so the estimate can be an unrelated line near the nominal speed. The estimate itself is unchanged.
- `vibration-diagnose`: in records longer than about 45 shaft revolutions, a faint unrelated line near the nominal speed is
  no longer taken for the shaft speed. The speed is estimated from a spectrum averaged over blocks of 30 revolutions. On the UPM
  recordings with 10 s segments and a nominal speed, this finds 4 of 4 outer-race and 4 of 4 inner-race faults instead of 1 and 2.
  `fft.averagedSpectrum` is new for this.
- `vibration-diagnose`: long records no longer raise false bearing findings from faint unrelated lines. The envelope
  spectrum of a record longer than about 45 shaft revolutions is averaged over blocks of 30 revolutions for `ratio`, `harmonics`
  and findings. On the CWRU recordings, 10 s records gave a finding on 3 of 4 healthy recordings before and on none now.
  Weak faults in long records can now be missed: with 10 s records, CWRU drive-end inner-race faults are found in 8 of 16 recordings
  instead of 16, but before, most recordings got a finding whatever their condition.
  **After updating:** `ratio` of such records is lower, often less than half, because it no longer grows with record length. If you
  trend `bearing.*.ratio` or compare it with a baseline or limit, set those again (`msg.reset` restarts a trend). Amplitudes and
  envelope peaks still come from the whole record.
- `vibration-diagnose`: a `ball` finding no longer needs a line at 1x BSF; 2x and 4x BSF are enough. On the CWRU drive-end
  recordings this finds 4 of 16 ball faults instead of none.
- `vibration-diagnose`: shaft harmonics are no longer reported as a bearing defect whose frequency coincides with them, such as
  BSF of a 6203 (1.99X). A finding within 1% of a shaft harmonic is withheld with a warning. On the CWRU fan-end recordings, 11 of 12 inner-race
  faults were also reported as `ball` before, and none is now.

## [0.4.0] - 2026-12-21

### Added

- `vibration-trend` node: tracks a numeric feature per `msg.topic` and outputs `{ value, ewma, slopePerHour, count }`: an exponentially
  weighted moving average and the least-squares slope over a window of N samples or a time span. `msg.reset` forgets a topic,
  `msg.timestamp` sets the time of a value, and the history can be kept in the node context (#13, #34).
- `trend.Trend` and `trend.toTimeMs` for programmatic use.
- `vibration-trend`: **Flat numbers** format with `value`, `ewma`, `slopePerHour` and `count`, and `topic` in `msg.tags`
  like the other nodes. `slopePerHour` is left out while it is `null` (#38).
- Example flow `trend` (#37).
- `vibration-fft`: optional frequency bands output their RMS as `bands[{ name, fromHz, toHz, rms }]`; bands are
  given in Hz or in orders of the running speed (`msg.rpm`), and `msg.bands` overrides them per message. At most
  64 bands per node or message (#1).
- `vibration-zone`: "Baseline-relative" mode: boundaries are a baseline times ratios for A/B, B/C and C/D
  (default 1.25, 1.5, 2), with the baseline set on the node or sent as `msg.baseline` (#2).
- `fft.bandsRms`, `fft.validateBands`, `zones.baselineBoundaries`, `zones.validateBaseline` for programmatic use.
- `vibration-zone`: optional hysteresis in % (off by default): the zone returns to a better one only once the value is
  that far below the boundary, so a value on a boundary does not flip zones; a worse zone is entered at once. The
  previous zone is kept per `msg.topic`. `zones.classifyWithHysteresis` and `zones.validateHysteresis` for
  programmatic use (#39).
- Output format option on features, fft, envelope and diagnose: **Flat numbers** writes `msg.payload` as a flat
  object of numbers (for example `peak1_freq`, `x1`, `BPFO_ratio`, `level_outer_race`) and adds
  `topic` from `msg.topic` to `msg.tags`; join them with a change node for node-red-contrib-influxdb.
- fft and envelope: **Series** format writes `[{ x: frequency, y: amplitude }]` for Dashboard 2 charts.
- `lib/format` for programmatic use.
- Example flow `store-and-chart`.
- Grafana dashboard for InfluxDB 2 (`grafana/vibration-dashboard.json`) and example flow `influxdb-grafana`.
- `demo/`: `docker compose up` starts Node-RED, InfluxDB and Grafana with a simulated pump and the dashboard loaded.
- `fft.resolveVelocityBand` and `fft.VELOCITY_BAND` for programmatic use.
- `lib/velocity`: `velocityRms()` gives velocity RMS in mm/s from acceleration (g, m/s2), velocity (mm/s, in/s)
  or displacement (um, mil) input, using the `UNITS` table of `lib/indicators` (#20). Exported as `velocity`
  from the package (#35).
- `lib/decode`: `decode()` turns a binary waveform (Buffer, Uint8Array or ArrayBuffer of int8, uint8, int16, uint16,
  int32, uint32, float32 or float64, either byte order) into numbers with a scale and offset. It rejects more than
  `maxLength` samples (default 1,048,576, the same limit as the nodes) before decoding anything (#15, #45).
- Japanese README (`README.ja.md`).

### Changed

- `vibration-zone` and `vibration-diagnose`: change detection remembers the last 1000 topics, so a flow with
  ever-changing topics does not grow memory without limit. A topic not seen since then counts as changed again.

### Fixed

- `vibration-features`: when the sample rate is below twice the upper velocity band edge, `velocityBand` now
  reports the band actually used (cut at Nyquist), the output gets `warnings` and the status turns yellow.
  A band whose low edge is at or above Nyquist gives an error that names the sample rate (#26).

## [0.3.0] - 2026-12-15

### Added

- `vibration-envelope` node: band-pass + Hilbert envelope spectrum with peak detection.
- `vibration-diagnose` node: shaft speed estimation near a nominal speed (or `msg.rpm`), 1X/2X/3X
  levels in mm/s, bearing defect indicators (BPFO, BPFI, BSF, FTF) from geometry or orders, and
  optional findings for bearing defects, unbalance and misalignment.
- `lib/envelope`, `lib/bearing`, `lib/diagnose` exported for programmatic use.
- Example flow `bearing-diagnosis`.
- `vibration-diagnose`: `msg.band` overrides the envelope band.
- `vibration-diagnose`: the status becomes a ring with a warning count when the analysis has warnings.
- `vibration-diagnose`: `changed` output flag and an "Only send when findings change" option.
- `vibration-diagnose`: input may be acceleration (g, m/s2), velocity (mm/s, in/s) or displacement
  (um, mil); shaft levels are always mm/s RMS. Velocity and displacement input add a warning (only when
  bearing indicators are requested), and displacement input produces no bearing findings.

### Changed

- All waveform nodes (features, fft, envelope, diagnose) now reject inputs longer than 1,048,576 samples by default; raise the limit with `vibrationMaxSamples` in settings.js.

### Fixed

- Example flows now include a tab, so they also run when used directly as a flow file.

## [0.2.0] - 2026-12-14

### Changed

- Require Node.js 24 or later (CI now runs on Node 24 only). Node 18 is end-of-life and current Node-RED 5 and mocha 12 tooling no longer supports it.

## [0.1.0] - 2026-12-14

### Added

- `vibration-features` node: time-domain features and velocity RMS from acceleration.
- `vibration-fft` node: windowed amplitude spectrum and peak detection.
- `vibration-zone` node: A–D zone classification with ISO 20816-3:2022, ISO 20816-3 Edition 2
  (no values bundled), ISO 10816-3:2009 and ISO 10816-1:1995 presets, custom boundaries,
  per-message overrides and change-only output per topic.
- Example flow simulating a pump accelerometer.
