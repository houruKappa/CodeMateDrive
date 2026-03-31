# Архитектура (старт)

## Монорепо

- apps/server - единый Auth + Signaling сервис
- apps/desktop - будет добавлено
- apps/mobile - будет добавлено
- packages/shared - общие типы и протоколы (план)
- packages/crypto - шифрование и ключи (план)
- packages/protocol - P2P/Sync контракты (план)

## Серверные компоненты

1. REST Auth API
- регистрация и логин
- refresh access token
- список и отзыв устройств

2. WebSocket Signaling
- register: устройство сообщает userId/deviceId
- find: поиск онлайн-устройств пользователя
- ice-candidate: пересылка кандидатов для WebRTC

3. Хранилище
- SQLite
- таблицы: users, devices, refresh_tokens

## Следующие шаги

- Добавить desktop/mobile приложения
- Вынести контракты в shared package
- Добавить криптопакет с AES-256-GCM и RSA
- Подключить PeerJS и очередь синхронизации
