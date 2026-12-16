# Node-RED with this checkout of node-red-contrib-vibration and the InfluxDB nodes.
# Build context is the repository root (see docker-compose.yml).
FROM node:24-alpine

WORKDIR /app
RUN npm install --omit=dev --no-audit --no-fund node-red@4 node-red-contrib-influxdb@0.7

# The package from this checkout, so the demo always matches the code in the repository.
COPY package.json index.js /pkg/
COPY lib /pkg/lib
COPY nodes /pkg/nodes
RUN npm install --omit=dev --no-audit --no-fund /pkg

COPY --chown=node:node demo/nodered/settings.js demo/nodered/flows.json demo/nodered/flows_cred.json /data/
RUN chown -R node:node /data
USER node
EXPOSE 1880
CMD ["node", "/app/node_modules/node-red/red.js", "--userDir", "/data"]
