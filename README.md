# CodeMate Drive

Начальный монорепо-каркас проекта с первым рабочим компонентом: Auth + Signaling сервер.

## Структура

- apps/server - Node.js сервис (REST auth + WebSocket signaling)
- docs - архитектурные заметки
- techQuest.md - исходное техническое задание
- TODO.md - дорожная карта задач

## Быстрый старт

1. Установить зависимости:

   npm install

2. Скопировать переменные окружения:

   copy apps\\server\\.env.example apps\\server\\.env

3. Запустить сервер в dev-режиме:

   npm run dev:server

4. В отдельном терминале запустить desktop-клиент:

   npm run start:desktop

5. Запустить mobile PWA (dev):

   npm run dev:mobile

6. Запустить CLI:

   npm run codemate

7. Запустить автотесты:

   npm test

## Реализовано в MVP сервера

- POST /auth/register
- POST /auth/login
- POST /auth/refresh
- GET /auth/devices
- POST /auth/devices/revoke
- POST /auth/keys/rotate
- POST /repos (auth)
- GET /repos (auth)
- POST /repos/share (auth)
- GET /repos/:name/members (auth)
- POST /repos/:name/keys/bulk (auth, owner)
- GET /repos/:name/keys?fileId=... (auth)
- POST /repos/:name/push (auth)
- GET /repos/:name/pull?since=...&includeBlobs=1 (auth)
- GET /repos/:name/snapshot?hash=... (auth)
- WebSocket /ws с сообщениями register, find, offer, answer, ice-candidate
- SQLite хранение пользователей, устройств, refresh-токенов
- Push-защита от non-fast-forward: 409 + headHash

## Реализовано в Desktop MVP

- Electron + React приложение с 3-панельным интерфейсом
- Локальная SQLite модель файлов
- CRUD-операции: создание, переименование, корзина, восстановление, удаление
- Избранное и поиск по имени
- Локальная очередь sync-задач со статусами pending/syncing/completed/failed
- Signaling клиент в main-процессе Electron (register/find/offer/answer/ice)
- Peer session state в UI (сигнальный handshake для подготовки WebRTC)
- WebRTC handshake в renderer (RTCPeerConnection + STUN Google)
- Data channel `codemate-sync` для передачи sync ping между устройствами
- Encrypted sync packet flow: prepare packet in main process, transfer over data channel, apply + ack on peer

## Реализовано в Mobile MVP (старт)

- Vite + React + Vite PWA Plugin
- Локальное хранилище IndexedDB через Dexie
- Нижняя навигация: Главная, Файлы, Репозитории, Профиль
- Экран последних файлов, избранного и локальной очереди синхронизации
- Импорт файлов через системный picker
- Экспорт файлов через Web Share API или download fallback
- Camera capture через mobile file input capture
- Biometric unlock MVP через WebAuthn (в supported secure contexts)

## Реализовано в CLI MVP (старт)

- Команды репозитория: init, clone, status, add, commit -m, log
- Команды управления: create-repo, list-repos, share-repo
- Команды sharing-криптопайплайна: repo-members, repo-keys-put, repo-keys-get
- Команды auth-контекста: login --email, logout, whoami
- Команда ротации ключей: rotate-keys --public-key-file --encrypted-private-key-file
- Команда revoke + rotate: revoke-device --device <id> --rotate --public-key-file ... --encrypted-private-key-file ...
- Команда rewrap конвертов: rewrap-repo-keys <repo> --file-ids-file ... --old-private-key-file ... --new-public-key-file ...
- Команда add-device orchestration: add-device --device <id> --public-key-file ... --encrypted-private-key-file ... --old-private-key-file ...
- `login` поддерживает server mode: `--token` и `--server`
- Команды push/pull/sync подключены к server API для обмена commit/blob объектами
- Локальные метаданные репозитория в папке .codemate
- Локальный реестр Drive-репозиториев: ~/.codemate-drive.json
- Для create/list/share/clone есть попытка работы через сервер API и fallback в локальный режим
- `clone` в server mode подтягивает snapshot и материализует файлы
- `push`/`sync` обрабатывают non-fast-forward конфликты с подсказками и pull fallback

## Пример sharing-процесса (MVP)

1. Владелец: `codemate share-repo my-repo dev@example.com`
2. Владелец: `codemate repo-members my-repo` (получить public keys участников)
3. Владелец: шифрует file keys публичными ключами участников
4. Владелец: `codemate repo-keys-put my-repo ./wrapped-keys.json`
5. Участник: `codemate repo-keys-get my-repo --file file-123`

## Пример ротации ключей (MVP+)

1. Сгенерировать новую пару ключей и зашифрованный приватный ключ на клиенте
2. Ротация аккаунт-ключей: `codemate rotate-keys --public-key-file ./next-public.pem --encrypted-private-key-file ./next-private.json`
3. Для revoke устройства с атомарной ротацией: `codemate revoke-device --device old-phone --rotate --public-key-file ... --encrypted-private-key-file ...`
4. Перешифровать owner-конверты по репозиторию: `codemate rewrap-repo-keys my-repo --file-ids-file ./file-ids.json --old-private-key-file ./prev-private.json --old-private-key-password <pwd> --new-public-key-file ./next-public.pem`
5. При добавлении нового устройства выполнить orchestrated rotate+rewrap: `codemate add-device --device new-laptop --public-key-file ./next-public.pem --encrypted-private-key-file ./next-private.json --old-private-key-file ./prev-private.json --old-private-key-password <pwd>`

## Тесты

- Node test suite в папке `tests/`
- Покрыто:
   - crypto roundtrip (RSA/AES/wrap-unwrap)
   - CLI smoke flow (init/add/commit/log)
   - encrypted sync packet flow (create/rename/favorite/trash/restore/delete)
   - server integration (auth + repos + sharing + signaling)
   - snapshot ACL integration checks (до/после share)
   - non-fast-forward push conflict integration check
   - sync processor retry/backoff unit test

## Документация

- `docs/architecture.md`
- `docs/api-reference.md`
- `docs/deployment-guide.md`
- `docs/go-live-guide.md`
- `docs/release-checklist.md`
- `docs/production-readiness-plan.md`
- `docs/tz-coverage-report.md`
- `docs/release-notes-v0.1.0.md`
- `docs/mobile-device-matrix.md`

## Важно

Сейчас это стартовая реализация для разработки. Для production и релиза используйте `docs/release-checklist.md` и `docs/go-live-guide.md` как финальные контрольные документы.

Для production потребуются:

- полноценная криптография и управление ключами
- ротация refresh-токенов и отзыв сессий
- строгая валидация входных данных
- rate-limits, аудит и hardening
