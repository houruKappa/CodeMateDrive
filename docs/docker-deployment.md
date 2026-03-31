# Docker Deployment (Server + Mobile Web)

Этот сценарий поднимает проект в Docker:

- backend API + WebSocket signaling
- mobile web (Vite build) через nginx
- reverse proxy на backend через домен API

Desktop остается нативным приложением (в Docker не запускается как пользовательский клиент).

## 1. Предусловия

1. Docker Engine 24+
2. Docker Compose v2
3. DNS уже указывает домены:
- codematedrive.website
- server.codematedrive.website

Для текущей прод-схемы:
- codematedrive.website -> 195.112.114.227
- server.codematedrive.website -> 195.112.114.227

## 2. Подготовка переменных

В корне проекта:

cp .env.docker.example .env.docker

Отредактировать файл .env.docker и обязательно заменить:

- JWT_ACCESS_SECRET
- JWT_REFRESH_SECRET

## 3. Запуск контейнеров

В корне проекта:

docker compose --env-file .env.docker up -d --build

Проверка:

docker compose ps
docker compose logs -f server
docker compose logs -f web

## 4. Проверка доступности

На сервере:

curl -H "Host: server.codematedrive.website" http://127.0.0.1/health

Ожидается ответ вида:

{"ok":true,"service":"codemate-auth-signaling"}

Из внешней сети:

- http://codematedrive.website
- http://server.codematedrive.website/health

Если нужен HTTPS, см. раздел 7.

## 5. Обновление после изменений

cd /opt/codemate-drive
git pull
docker compose --env-file .env.docker up -d --build

## 6. Остановка и удаление

Остановить:

docker compose --env-file .env.docker down

Остановить и удалить volume базы:

docker compose --env-file .env.docker down -v

## 7. HTTPS (рекомендуется)

Варианты:

1. Cloudflare proxy + SSL mode Full/Full strict
2. Хостовой nginx + certbot перед Docker (терминировать TLS на хосте и проксировать в контейнер web)
3. Отдельный reverse-proxy контейнер (Traefik/Caddy)

Для быстрого старта можно оставить HTTP, но для PWA и auth в проде нужен HTTPS.

## 8. Desktop подключение к Docker API

Desktop должен использовать API домен:

PowerShell:

$env:CODEMATE_SERVER_URL="https://server.codematedrive.website"
npm run start:desktop

## 9. Что хранится постоянно

SQLite находится в named volume:

- codemate_data

Проверить volume:

docker volume ls
