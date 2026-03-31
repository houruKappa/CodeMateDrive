FROM node:20-bookworm-slim

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
COPY apps/server/package.json ./apps/server/package.json
RUN npm ci --omit=dev --workspace @codemate/server \
    --fetch-retries=5 \
    --fetch-retry-factor=2 \
    --fetch-retry-mintimeout=20000 \
    --fetch-retry-maxtimeout=120000 \
    && npm cache clean --force

COPY apps/server ./apps/server

RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=4000
ENV DB_PATH=./data/codemate.db

EXPOSE 4000

CMD ["node", "apps/server/src/index.js"]
