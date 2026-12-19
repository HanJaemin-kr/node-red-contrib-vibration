# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `vibration-trend` node: tracks a numeric feature per `msg.topic` and outputs `{ value, ewma, slopePerHour, count }`: an exponentially
  weighted moving average and the least-squares slope over a window of N samples or a time span. `msg.reset` forgets a topic,
  `msg.timestamp` sets the time of a value, and the history can be kept in the node context (#13).
- `trend.Trend` and `trend.toTimeMs` for programmatic use.
- `vibration-fft`: optional frequency bands output their RMS as `bands[{ name, fromHz, toHz, rms }]`; bands are
  given in Hz or in orders of the running speed (`msg.rpm`), and `msg.bands` overrides them per message (#1).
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
  or displacement (um, mil) input, using the `UNITS` table of `lib/indicators` (#20).

### Changed

- `vibration-fft`: at most 64 bands per node or `msg.bands`, so one message cannot ask for an unbounded amount
  of work.
- `vibration-zone` and `vibration-diagnose`: change detection remembers the last 1000 topics, so a flow with
  ever-changing topics does not grow memory without limit. A topic not seen since then counts as changed again.
- `decode.decode` rejects a buffer with more than `maxLength` samples (default 1,048,576, the same limit as the
  nodes) before it decodes anything. The message names the `maxLength` option, since `vibrationMaxSamples` only
  applies to the nodes (#45).

### Fixed

- `vibration-trend`: a topic named `__proto__` is now kept in the persisted context (#34).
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
