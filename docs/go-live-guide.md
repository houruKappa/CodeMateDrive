# CodeMate Drive: Go-Live Guide (VPS + Clients)

Updated: 2026-03-28

This guide explains how to bring the current project from dev mode to a production candidate:
- deploy backend/signaling on VPS,
- build and distribute Desktop client,
- publish Mobile PWA,
- run final smoke checks.

## 1. Current Reality (Important)

Project status now is a strong MVP, not final production:
- Backend/API/Signaling: works.
- Desktop app: works in dev mode, no release packaging pipeline yet.
- Mobile app: works as PWA, build is available.
- CLI: works from repo entrypoint (`node apps/cli/src/index.js`).

Before full production, keep focus on:
- e2e/load/security checks,
- observability hardening (metrics/alerts/runbook),
- release pipeline for Desktop installer builds.

## 2. Prerequisites

- VPS with Ubuntu 22.04+.
- Domain name for API (example: `api.yourdomain.com`).
- SSH access + sudo rights.
- Local machine for client builds (Windows recommended for Windows Desktop installer).

## 3. Backend Deployment to VPS

### 3.1 Install system dependencies

```bash
sudo apt update
sudo apt install -y curl git nginx certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v
npm -v
```

### 3.2 Upload project and install packages

```bash
cd /opt
sudo git clone <YOUR_REPO_URL> codemate-drive
sudo chown -R $USER:$USER /opt/codemate-drive
cd /opt/codemate-drive
npm ci
```

### 3.3 Create production `.env`

Create file: `/opt/codemate-drive/.env`

```env
NODE_ENV=production
PORT=4000
CORS_ORIGIN=https://app.yourdomain.com
TRUST_PROXY=1
JWT_ACCESS_SECRET=REPLACE_WITH_STRONG_RANDOM
JWT_REFRESH_SECRET=REPLACE_WITH_STRONG_RANDOM
JWT_ACCESS_TTL=15m
JWT_REFRESH_TTL=30d
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=300
AUTH_RATE_LIMIT_WINDOW_MS=60000
AUTH_RATE_LIMIT_MAX=30
DB_PATH=./data/codemate.db
```

Create persistent DB folder:

```bash
mkdir -p /opt/codemate-drive/data
```

### 3.4 Run server with PM2

```bash
sudo npm i -g pm2
cd /opt/codemate-drive
pm2 start npm --name codemate-server -- run start:server
pm2 save
pm2 startup
```

Health check:

```bash
curl http://127.0.0.1:4000/health
```

### 3.5 Configure Nginx reverse proxy

Create `/etc/nginx/sites-available/codemate`:

```nginx
server {
    server_name api.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSocket support (for signaling)
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

Enable and reload:

```bash
sudo ln -s /etc/nginx/sites-available/codemate /etc/nginx/sites-enabled/codemate
sudo nginx -t
sudo systemctl reload nginx
```

TLS certificate:

```bash
sudo certbot --nginx -d api.yourdomain.com
```

### 3.6 Basic operations

```bash
pm2 logs codemate-server
pm2 status
pm2 restart codemate-server
```

## 4. Desktop Client: Build to Installable App

Current desktop workspace has only `start` script and runs in dev mode.
To distribute as app (`.exe` installer), add packaging pipeline.

### 4.1 Add packager (once)

```bash
npm i -D -w @codemate/desktop electron-builder
```

### 4.2 Add build scripts in `apps/desktop/package.json`

Example:

```json
{
  "scripts": {
    "start": "electron .",
    "dist:win": "electron-builder --win nsis"
  }
}
```

### 4.3 Build installer

```bash
npm run dist:win -w @codemate/desktop
```

Artifacts will appear under desktop dist/output folder (depends on builder config).

### 4.4 Point Desktop to production API

Desktop reads `CODEMATE_SERVER_URL` env in main process.
Run with prod API URL:

```bash
set CODEMATE_SERVER_URL=https://api.yourdomain.com
npm run start:desktop
```

(For permanent behavior in release, add settings UI default and/or packaged env strategy.)

## 5. Mobile Client: PWA Release

### 5.1 Build

```bash
npm run build -w @codemate/mobile
```

Output: `apps/mobile/dist`.

### 5.2 Host PWA

Host `apps/mobile/dist` on static hosting or Nginx (example `app.yourdomain.com`).

Important:
- HTTPS is required for service worker and some Web APIs.
- In app profile, set backend URL to `https://api.yourdomain.com`.

## 6. TURN Server (Recommended for Stable P2P)

For reliable peer connectivity across NATs, add TURN (not only STUN).
Without TURN, some users will fail to establish direct channels.

Minimal practical path:
- deploy coturn on VPS,
- configure credentials,
- wire TURN config into signaling/WebRTC clients.

## 7. Smoke Checklist Before Demo/Release

### Backend
- `/health` responds through HTTPS domain.
- Auth register/login/refresh works.
- Repo create/share/push/pull works.
- WebSocket signaling works behind Nginx.

### Desktop
- Login/logout works.
- File create/rename/move/favorite/trash/restore/delete works.
- Sync queue transitions are visible and sane.
- Import from local machine works.

### Mobile
- Install PWA and open successfully.
- File picker import works.
- Camera capture flow works (where supported).
- Export works (Web Share or fallback download).
- Profile shows proper capability matrix.

## 8. Backup and Recovery (Minimum)

For SQLite backend (`DB_PATH`):
- daily backup of DB file,
- keep at least 7 snapshots,
- test restore once.

Example cron (daily 03:10):

```bash
mkdir -p /opt/backups/codemate
crontab -e
```

Add line:

```cron
10 3 * * * cp /opt/codemate-drive/data/codemate.db /opt/backups/codemate/codemate-$(date +\%F).db
```

## 9. Suggested Next Steps (7-10 day plan)

1. Add Desktop release packaging (electron-builder) and verify installer install/uninstall.
2. Deploy backend to VPS with TLS + PM2 + Nginx.
3. Publish mobile PWA from `dist` and validate on Android/iOS.
4. Add TURN for better P2P reliability.
5. Run final integration + smoke checklist and lock release notes.
