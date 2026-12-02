FROM node:24-slim

WORKDIR /app
COPY package.json ./
COPY bin ./bin
COPY src ./src

ENV NODE_ENV=production
USER node

ENTRYPOINT ["node", "bin/agent-radar.mjs", "mcp"]
