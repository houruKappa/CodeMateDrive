# Deployment Guide

## 1. Prerequisites

- Node.js 20+ (LTS recommended)
- npm 10+
- Windows/Linux/macOS for local environment
- Optional: Render/Railway/VPS for server hosting

## 2. Install

```bash
npm install
```

## 3. Server Configuration

Create env file:

```bash
copy apps\\server\\.env.example apps\\server\\.env
```

Key variables:

- PORT
- JWT_ACCESS_SECRET
- JWT_REFRESH_SECRET
- JWT_ACCESS_TTL
- JWT_REFRESH_TTL
- DB_PATH
- CORS_ORIGIN

## 4. Run Components

Server:

```bash
npm run dev:server
```

Desktop:

```bash
npm run start:desktop
```

Mobile PWA dev:

```bash
npm run dev:mobile
```

CLI:

```bash
npm run codemate
```

## 5. Production Build Steps

Mobile build:

```bash
npm run build -w @codemate/mobile
```

Server run (prod mode):

```bash
npm run start:server
```

## 6. Validation Checklist

- `npm test` passes
- `/health` responds with ok=true
- CLI commands run (`init`, `status`, `commit`, `list-repos`)
- Desktop app opens and sync queue is visible
- Mobile build outputs `apps/mobile/dist`
- Mobile advanced flows validated against `docs/mobile-device-matrix.md`

## 7. Security Notes

- Replace default JWT secrets before deployment.
- Store secrets in platform secret manager.
- Enable HTTPS/TLS for public API domain.
- Restrict CORS_ORIGIN for production domains.
- Schedule key rotation procedure for JWT secrets.

## 8. Docker Option

If you want to run backend + mobile web in containers, use:

- [docs/docker-deployment.md](docs/docker-deployment.md)

This keeps desktop app native, but deploys server and mobile web via Docker Compose.
