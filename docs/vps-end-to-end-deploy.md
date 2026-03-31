# CodeMate Drive: Полный запуск в прод (Desktop + Backend/WS + Mobile PWA на VPS)

Обновлено: 2026-03-31

Эта инструкция закрывает весь цикл:

1. Сборка Desktop в установщик
2. Выкладка Backend + WebSocket signaling на VPS
3. Выкладка Mobile PWA на тот же VPS
4. Публикация наружу через HTTPS
5. Проверка, что все доступно извне

Ниже путь, который можно пройти пошагово без догадок.

---

## 0) Целевая схема (что получится)

- Домен API: https://server.codematedrive.website
	- Проксирует Node сервер на localhost:4000
	- Включает WebSocket upgrade для signaling
- Домен Web/PWA: https://codematedrive.website
	- Раздает статический билд mobile клиента из apps/mobile/dist
- Desktop приложение:
	- Сборка в .exe/.msi локально
	- Подключается к API домену server.codematedrive.website

Рекомендуется 2 поддомена, а не один:

- проще CORS
- проще SSL и диагностика
- чище разделение backend и frontend

---

## 1) Что подготовить до старта

### 1.1 VPS

- Ubuntu 22.04+ (или 24.04)
- 2 CPU / 4 GB RAM минимум
- Открыты порты 22, 80, 443

### 1.2 DNS

Создайте A-записи:

- server.codematedrive.website -> 195.112.114.227
- codematedrive.website -> 195.112.114.227

### 1.3 Локальная машина (для Desktop build)

- Windows 10/11
- Node.js 20+
- npm 10+

Проверка:

node -v
npm -v

---

## 2) Подготовка репозитория к прод-сборке Desktop

Сейчас в apps/desktop/package.json есть только старт через electron. Для инсталлятора добавьте electron-builder.

### 2.1 Установить dev-зависимость

В корне проекта:

npm i -D -w @codemate/desktop electron-builder

### 2.2 Обновить apps/desktop/package.json

Добавьте:

- скрипт dist:win
- секцию build (минимальная конфигурация)

Пример секции scripts:

"scripts": {
	"start": "electron .",
	"dist:win": "electron-builder --win nsis"
}

Пример секции build:

"build": {
	"appId": "com.codemate.drive",
	"productName": "CodeMate Drive",
	"files": [
		"src/**/*",
		"package.json"
	],
	"directories": {
		"output": "dist"
	},
	"win": {
		"target": ["nsis"]
	}
}

### 2.3 Важно по URL сервера в Desktop

Desktop main уже читает переменную окружения CODEMATE_SERVER_URL.

Для локального запуска перед сборкой:

PowerShell:

$env:CODEMATE_SERVER_URL = "https://server.codematedrive.website"
npm run start:desktop

---

## 3) Сборка Desktop приложения (Windows)

### 3.1 Чистая установка

В корне проекта:

npm ci

### 3.2 Сборка

npm run dist:win -w @codemate/desktop

### 3.3 Где артефакт

Обычно:

apps/desktop/dist/

Там будет установщик (обычно .exe для NSIS).

### 3.4 Проверка сборки

1. Установите приложение
2. Выполните login
3. Проверьте синхронизацию
4. Проверьте принудительный logout при невалидной сессии

---

## 4) Деплой Backend + WS на VPS

Все команды ниже выполняются на VPS.

### 4.1 Установка системных пакетов

sudo apt update
sudo apt install -y curl git nginx certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

Проверка:

node -v
npm -v

### 4.2 Клонирование проекта

cd /opt
sudo git clone <ВАШ_REPO_URL> codemate-drive
sudo chown -R $USER:$USER /opt/codemate-drive
cd /opt/codemate-drive

### 4.3 Установка зависимостей

npm ci

### 4.4 Создание .env

Файл:

/opt/codemate-drive/apps/server/.env

Пример:

NODE_ENV=production
PORT=4000
CORS_ORIGIN=https://codematedrive.website
TRUST_PROXY=1
JWT_ACCESS_SECRET=ЗДЕСЬ_СЛОЖНЫЙ_СЕКРЕТ_1
JWT_REFRESH_SECRET=ЗДЕСЬ_СЛОЖНЫЙ_СЕКРЕТ_2
JWT_ACCESS_TTL=15m
JWT_REFRESH_TTL=30d
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=300
AUTH_RATE_LIMIT_WINDOW_MS=60000
AUTH_RATE_LIMIT_MAX=30
JSON_BODY_LIMIT=50mb
DB_PATH=./data/codemate.db

Создайте директорию БД:

mkdir -p /opt/codemate-drive/data

### 4.5 Запуск через PM2

sudo npm i -g pm2
cd /opt/codemate-drive
pm2 start npm --name codemate-server -- run start:server
pm2 save
pm2 startup

Проверка локального health:

curl http://127.0.0.1:4000/health

---

## 5) Публикация наружу через Nginx + SSL

### 5.1 Конфиг API (backend + websocket)

Файл:

/etc/nginx/sites-available/codemate-api

Содержимое:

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

				# WebSocket support
				proxy_set_header Upgrade $http_upgrade;
				proxy_set_header Connection "upgrade";
		}
}

### 5.2 Конфиг APP (mobile PWA)

Файл:

/etc/nginx/sites-available/codemate-app

Содержимое:

server {
		listen 80;
		server_name codematedrive.website;

		root /var/www/codemate-mobile;
		index index.html;

		location / {
				try_files $uri $uri/ /index.html;
		}

		# Чтобы сервис-воркер и манифест корректно обновлялись
		location = /sw.js {
				add_header Cache-Control "no-cache";
		}

		location = /manifest.webmanifest {
				add_header Cache-Control "no-cache";
		}
}

### 5.3 Включить сайты

sudo ln -s /etc/nginx/sites-available/codemate-api /etc/nginx/sites-enabled/codemate-api
sudo ln -s /etc/nginx/sites-available/codemate-app /etc/nginx/sites-enabled/codemate-app
sudo nginx -t
sudo systemctl reload nginx

### 5.4 Выпустить сертификаты

sudo certbot --nginx -d server.codematedrive.website -d codematedrive.website

Проверка:

- https://server.codematedrive.website/health
- https://codematedrive.website

---

## 6) Выкладка Mobile PWA на тот же VPS

Сборку mobile можно делать локально и загружать dist, либо собирать на сервере. Ниже простой и надежный путь: собрать на VPS.

### 6.1 Сборка

cd /opt/codemate-drive
npm ci
npm run build -w @codemate/mobile

### 6.2 Копирование билда в web root

sudo mkdir -p /var/www/codemate-mobile
sudo rsync -av --delete /opt/codemate-drive/apps/mobile/dist/ /var/www/codemate-mobile/

### 6.3 Права

sudo chown -R www-data:www-data /var/www/codemate-mobile
sudo find /var/www/codemate-mobile -type d -exec chmod 755 {} \;
sudo find /var/www/codemate-mobile -type f -exec chmod 644 {} \;

### 6.4 Проверка извне

Откройте:

- https://codematedrive.website

Дальше в mobile профиле укажите сервер:

https://server.codematedrive.website

---

## 7) CORS и почему это важно

На backend обязательно:

CORS_ORIGIN=https://codematedrive.website

Если будете использовать дополнительный домен/стейджинг, добавьте поддержку этого origin в конфиг сервера (или временно разрешите список origin).

---

## 8) Команды ежедневной эксплуатации

### Backend

pm2 status
pm2 logs codemate-server
pm2 restart codemate-server

### Nginx

sudo nginx -t
sudo systemctl reload nginx

### Перевыкладка mobile

cd /opt/codemate-drive
git pull
npm ci
npm run build -w @codemate/mobile
sudo rsync -av --delete /opt/codemate-drive/apps/mobile/dist/ /var/www/codemate-mobile/

### Перевыкладка backend

cd /opt/codemate-drive
git pull
npm ci
pm2 restart codemate-server

---

## 9) Бэкапы SQLite

Создайте папку:

mkdir -p /opt/backups/codemate

Добавьте cron:

crontab -e

Строка:

10 3 * * * cp /opt/codemate-drive/data/codemate.db /opt/backups/codemate/codemate-$(date +\%F).db

Рекомендуется хранить копии и вне VPS (S3/другой сервер).

---

## 10) Финальный smoke test (обязательно)

### 10.1 Backend/API

1. Открывается https://server.codematedrive.website/health
2. Работает register/login/refresh
3. Работает /drive/sync
4. WebSocket signaling работает через HTTPS прокси

### 10.2 Mobile

1. Открывается https://codematedrive.website с телефона
2. Установка в PWA проходит
3. Login-first экран показывается до входа
4. После логина файл-операции доступны
5. При истечении/невалидном токене происходит авто-выход

### 10.3 Desktop

1. Установщик ставится без ошибок
2. Логин проходит к server.codematedrive.website
3. Синхронизация работает
4. При 401/invalid session выполняется авто-выход

---

## 11) Частые проблемы и быстрые решения

### Проблема: Mobile не достучался до API

Проверьте:

1. CORS_ORIGIN в .env
2. SSL сертификат живой
3. Nginx прокси на server.codematedrive.website указывает на 127.0.0.1:4000

### Проблема: WebSocket не работает

Проверьте в API Nginx конфиге:

- proxy_set_header Upgrade $http_upgrade;
- proxy_set_header Connection "upgrade";

### Проблема: Desktop стартует, но не логинится

Проверьте:

1. что у приложения указан верный URL API
2. что домен server.codematedrive.website доступен извне
3. что сервер реально работает в pm2

### Проблема: После деплоя mobile открывается старая версия

Сделайте:

1. жесткий reload в браузере
2. очистку PWA cache/service worker
3. проверьте что rsync реально обновил файлы в /var/www/codemate-mobile

---

## 12) Рекомендуемый порядок выполнения (коротко)

1. Поднять backend на VPS
2. Настроить Nginx + SSL для server и root-домена
3. Собрать и выложить mobile dist
4. Проверить mobile извне
5. Добавить electron-builder и собрать desktop установщик
6. Прогнать общий smoke test

После этого у вас будет:

- backend в проде
- mobile web/PWA доступна извне
- desktop как устанавливаемое приложение
