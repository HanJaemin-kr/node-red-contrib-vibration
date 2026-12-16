# Demo: Node-RED + InfluxDB + Grafana

One command starts a simulated pump, analyses it with this package and shows the result in Grafana.

```sh
cd demo
docker compose up --build
```

Then open:

| | URL | Login |
|---|---|---|
| Grafana (dashboard is the home page) | http://localhost:3000 | none to view; `admin` / `demo-password-change-me` to edit |
| Node-RED editor | http://localhost:1880 | none |
| InfluxDB | http://localhost:8086 | `admin` / `demo-password-change-me` |

Data appears after a few seconds. A simulated 1500 rpm pump with a 6205 bearing alternates between a healthy
signal (`pump-01 (healthy)`) and an outer-race defect (`pump-01 (outer-race defect)`) every 2 seconds, so the
`BPFO_ratio` panel and the fault level timeline show both cases side by side.

## What runs

```text
inject (2 s) -> simulated accelerometer -> features (flat) -> change [payload, tags] -> influxdb out (features)
                                        -> diagnose (flat)  -> change [payload, tags] -> influxdb out (diagnosis)
```

- **nodered**: built from this checkout (`../lib`, `../nodes`), so the demo always runs the code in the repository,
  plus `node-red-contrib-influxdb`. The flow is `nodered/flows.json`.
- **influxdb**: InfluxDB 2 with org `demo-org` and bucket `vibration`.
- **grafana**: the data source and the dashboard [`../grafana/vibration-dashboard.json`](../grafana/README.md)
  are provisioned from `grafana/provisioning/`.

## Options

- Ports are bound to `127.0.0.1` only. If a port is taken, set `GRAFANA_PORT`, `NODERED_PORT` or `INFLUXDB_PORT`,
  for example `GRAFANA_PORT=3300 docker compose up`.
- Edits made in the Node-RED editor are not saved; the flow is reset when the container is recreated.
- Stop and remove everything, including the stored data: `docker compose down -v`.

## Not for production

The tokens and passwords in this folder are public demo values and credentials are stored unencrypted. Keep the ports
on localhost. For a real installation, create your own token and follow [grafana/README.md](../grafana/README.md).
