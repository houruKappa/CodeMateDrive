FROM node:20-bookworm-slim AS build

WORKDIR /app

COPY package*.json ./
COPY apps/mobile/package.json ./apps/mobile/package.json
RUN npm ci --workspace @codemate/mobile \
    --fetch-retries=5 \
    --fetch-retry-factor=2 \
    --fetch-retry-mintimeout=20000 \
    --fetch-retry-maxtimeout=120000

COPY apps/mobile ./apps/mobile
RUN npm run build -w @codemate/mobile

FROM nginx:1.27-alpine

COPY docker/nginx/templates/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/apps/mobile/dist /usr/share/nginx/html

EXPOSE 80
