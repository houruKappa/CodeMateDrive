# CodeMate Drive: требования и пошаговый запуск

Обновлено: 2026-03-31

Документ собран по текущему состоянию репозитория (workspace package.json, lockfile, package.json каждого приложения, текущий server config).

## 1. Что должно быть установлено

1. Node.js: 20.x LTS (рекомендовано 20.11+)
2. npm: 10.x+
3. ОС для локальной разработки:
- Windows 10/11 или Linux/macOS
4. Для прод-сервера:
- Linux VPS (Ubuntu 22.04/24.04)
- Открытые порты: 22, 80, 443

Почему именно так:
- В проекте lockfileVersion=3 (npm 9/10), лучше использовать npm 10.
- Есть native-модуль better-sqlite3, под него нужен совместимый Node ABI.

## 2. Фактические версии пакетов в проекте

### 2.1 Корень монорепо

- workspaces: apps/*, packages/*
- ключевые скрипты:
  - npm run dev:server
  - npm run start:server
  - npm run start:desktop
  - npm run dev:mobile
  - npm run codemate
  - npm test

### 2.2 Backend (@codemate/server)

- bcrypt: ^5.1.1
- better-sqlite3: ^11.8.1
- cors: ^2.8.5
- dotenv: ^16.4.7
- express: ^4.21.2
- jsonwebtoken: ^9.0.2
- ws: ^8.18.0

### 2.3 Desktop (@codemate/desktop)

- electron: ^35.1.4
- react/react-dom: ^18.3.1
- ws: ^8.18.1
- jszip: ^3.10.1
- mammoth: ^1.8.0
- pdfjs-dist: ^4.10.38

### 2.4 Mobile (@codemate/mobile)

- react/react-dom: ^18.3.1
- dexie: ^4.0.8
- vite: ^5.4.14
- @vitejs/plugin-react: ^4.5.0
- vite-plugin-pwa: ^0.20.5

### 2.5 CLI (@codemate/cli)

- commander: ^12.1.0

## 3. Переменные окружения сервера (фактически используемые)

Сервер читает (apps/server/src/config.js):

- PORT (по умолчанию 4000)
- CORS_ORIGIN (по умолчанию *)
- TRUST_PROXY ("1" включает trust proxy)
- JWT_ACCESS_SECRET
- JWT_REFRESH_SECRET
- JWT_ACCESS_TTL (по умолчанию 15m)
- JWT_REFRESH_TTL (по умолчанию 30d)
- RATE_LIMIT_WINDOW_MS (по умолчанию 60000)
- RATE_LIMIT_MAX (по умолчанию 300)
- AUTH_RATE_LIMIT_WINDOW_MS (по умолчанию 60000)
- AUTH_RATE_LIMIT_MAX (по умолчанию 30)
- JSON_BODY_LIMIT (по умолчанию 50mb)
- DB_PATH (по умолчанию ./codemate.db)
- NODE_ENV (production/development)

Важно:
- При запуске через workspace-скрипт сервер ожидает .env в apps/server/.env.

## 4. Пошаговый локальный запуск (dev)

### Шаг 1. Установить зависимости

В корне проекта:

npm install

### Шаг 2. Создать .env для сервера

Windows (из корня репозитория):

copy apps\server\.env.example apps\server\.env

Linux/macOS:

cp apps/server/.env.example apps/server/.env

### Шаг 3. Запустить backend

npm run dev:server

Проверка:

http://127.0.0.1:4000/health

Ожидаемо: {"ok":true,...}

### Шаг 4. Запустить desktop

В отдельном терминале:

npm run start:desktop

Если сервер не на localhost:4000, перед запуском задать URL:

PowerShell:

$env:CODEMATE_SERVER_URL="https://server.codematedrive.website"
npm run start:desktop

### Шаг 5. Запустить mobile (dev)

В отдельном терминале:

npm run dev:mobile

## 5. Пошаговый прод-запуск (VPS + домен)

Ниже сценарий для твоего текущего случая: роутер уже настроен, есть публичный IP, домен, VM в локальной сети.

### Шаг 1. DNS

В DNS зоне домена:

- A @ -> 195.112.114.227
- A server -> 195.112.114.227

Проверка:

nslookup codematedrive.website
nslookup server.codematedrive.website

### Шаг 2. Подготовить VPS

sudo apt update
sudo apt install -y curl git nginx certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

Проверка:

node -v
npm -v

### Шаг 3. Залить проект на VPS

Вариант через git:

cd /opt
sudo git clone <REPO_URL> codemate-drive
sudo chown -R $USER:$USER /opt/codemate-drive
cd /opt/codemate-drive

### Шаг 4. Установить зависимости

npm ci

Если npm ci не проходит из-за ограничений хоста:

npm install

### Шаг 5. Настроить apps/server/.env

Создать файл /opt/codemate-drive/apps/server/.env:

NODE_ENV=production
PORT=4000
CORS_ORIGIN=https://codematedrive.website
TRUST_PROXY=1
JWT_ACCESS_SECRET=<очень_сложный_секрет_1>
JWT_REFRESH_SECRET=<очень_сложный_секрет_2>
JWT_ACCESS_TTL=15m
JWT_REFRESH_TTL=30d
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=300
AUTH_RATE_LIMIT_WINDOW_MS=60000
AUTH_RATE_LIMIT_MAX=30
JSON_BODY_LIMIT=50mb
DB_PATH=./codemate.db

### Шаг 6. Запустить backend как сервис (PM2)

sudo npm i -g pm2
cd /opt/codemate-drive
pm2 start "npm run start:server" --name codemate-server
pm2 save
pm2 startup

Проверка локально на VM:

curl http://127.0.0.1:4000/health

### Шаг 7. Собрать mobile и выложить статику

cd /opt/codemate-drive
npm run build -w @codemate/mobile
sudo mkdir -p /var/www/codemate-mobile
sudo rsync -av --delete /opt/codemate-drive/apps/mobile/dist/ /var/www/codemate-mobile/
sudo chown -R www-data:www-data /var/www/codemate-mobile

### Шаг 8. Настроить nginx

Файл /etc/nginx/sites-available/codemate:

server {
    listen 80;
    server_name codematedrive.website;

    root /var/www/codemate-mobile;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }
}

server {
    listen 80;
    server_name server.codematedrive.website;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}

Включить сайт:

sudo ln -sf /etc/nginx/sites-available/codemate /etc/nginx/sites-enabled/codemate
sudo nginx -t
sudo systemctl reload nginx

### Шаг 9. Выпустить HTTPS

sudo certbot --nginx -d codematedrive.website -d server.codematedrive.website

Проверка извне:

https://codematedrive.website
https://server.codematedrive.website/health

### Шаг 10. Подключить mobile/desktop к backend

- В mobile в поле Server URL указать:
  https://server.codematedrive.website
- Для desktop перед запуском указать переменную:

PowerShell:

$env:CODEMATE_SERVER_URL="https://server.codematedrive.website"
npm run start:desktop

## 6. Сборка desktop-инсталлятора (если нужен .exe)

Сейчас в apps/desktop/package.json нет скрипта сборки инсталлятора, только start.

Минимально нужно добавить electron-builder:

npm i -D -w @codemate/desktop electron-builder

И добавить scripts, например:

"dist:win": "electron-builder --win nsis"

После этого:

npm run dist:win -w @codemate/desktop

## 7. Что проверить после запуска (чеклист)

1. Backend health: /health возвращает ok=true
2. Mobile сайт открывается по HTTPS
3. Login-first на mobile работает (до входа только auth)
4. При просроченном токене mobile делает авто-logout
5. Desktop логинится к server.codematedrive.website
6. При 401 desktop делает авто-logout
7. npm test проходит на локальной машине

## 8. Типовые проблемы

1. better-sqlite3 не ставится:
- проверь Node 20
- закрой процессы, которые держат .node модуль
- повтори npm rebuild better-sqlite3

2. CORS ошибки на mobile:
- CORS_ORIGIN должен быть https://codematedrive.website
- перезапусти сервер: pm2 restart codemate-server

3. WebSocket не поднимается:
- проверь блок Upgrade/Connection в nginx
- проверь, что backend доступен локально на 127.0.0.1:4000

4. Сайт по домену не открывается:
- проверь A-записи
- проверь проброс 80/443 на VM
- проверяй с мобильного интернета (не из той же LAN, чтобы исключить NAT loopback)
