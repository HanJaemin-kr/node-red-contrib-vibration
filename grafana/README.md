# Grafana dashboard

A dashboard for the **flat output** of the `features`, `trend` and `diagnose` nodes, stored in InfluxDB 2 and read with Flux.

![Dashboard](../docs/images/grafana-dashboard.png)

| Panel | Field | Measurement |
|---|---|---|
| Velocity RMS (mm/s) with ISO 10816 group 2, rigid support boundaries 1.4 / 2.8 / 4.5 mm/s | `velocityRms` | `features` |
| Outer-race indicator (`BPFO_ratio`, 3 = detection threshold) | `BPFO_ratio` | `diagnosis` |
| Fault levels (0 none, 1 medium, 2 high) | `level_outer_race`, `level_inner_race`, `level_ball`, `level_cage`, `level_unbalance`, `level_misalignment` | `diagnosis` |
| Worst level now | `worstLevel` | `diagnosis` |
| Crest factor and kurtosis | `crestFactor`, `kurtosis` | `features` |
| Shaft 1X and 2X (mm/s) | `x1`, `x2` | `diagnosis` |
| Moving average of the velocity RMS (mm/s) | `ewma` | `trend` |
| Slope of the velocity RMS (mm/s per hour) | `slopePerHour` | `trend` |

The boundary lines on the first panel are an example for one machine class. Change the thresholds of that panel
to match your machine and your copy of the standard.

## Try it with Docker

`docker compose up` in [demo/](../demo/README.md) starts Node-RED, InfluxDB and Grafana with this dashboard already loaded.

## Set up

1. Install [node-red-contrib-influxdb](https://flows.nodered.org/node/node-red-contrib-influxdb) in Node-RED.
2. Import the example flow **influxdb-grafana** (Menu → Import → Examples → node-red-contrib-vibration).
   It simulates a pump, runs `features`, `trend` (on `payload.velocityRms`) and `diagnose` with **Flat numbers**, joins fields and
   tags with a change node and writes them with three `influxdb out` nodes (measurements `features`, `trend` and `diagnosis`).
3. Edit the `InfluxDB 2` config node: URL, and the API token with write access. Set organisation and bucket on
   the three `influxdb out` nodes. Deploy.
4. In Grafana, add an **InfluxDB** data source with query language **Flux**, your organisation, default bucket and a
   token with read access.
5. Import `vibration-dashboard.json` (Dashboards → New → Import). Choose the InfluxDB data source in the **Data source** variable at the top.
6. Set the **Bucket** variable if it is not `vibration`. **Machine (topic)** lists the `topic` tag values, which come
   from `msg.topic` in Node-RED.

To use your own flow, send `msg.topic` (the machine name), keep the measurement names `features`, `trend` and `diagnosis`, and join
fields and tags with a change node: set `msg.payload` to the JSONata expression `[payload, tags]`.

## Notes

- The dashboard was checked with InfluxDB 2.x and Grafana 13 using the simulated pump above. It has not been checked
  against recordings from real machines.
- Alerting is not included. A Grafana alert rule on `worstLevel` (for example, fire when it reaches 2) is a natural next step.
