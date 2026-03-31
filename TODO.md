# CodeMate Drive - Актуальный TODO

Обновлено: 2026-03-26

Полная P2P-синхронизация end-to-end для всех сценариев
Сейчас базовый encrypted sync есть, но не закрыты все recovery/edge-cases и гарантии стабильности между desktop и mobile.

Полноценный workflow разрешения конфликтов
Есть conflict-copy и базовые индикаторы, но нет полного merge-процесса в UI (сравнение версий, явная финализация, удобный flow для пользователя).

Merge/rebase стратегия для репозиториев на уровне транспорта
Non-fast-forward уже обработан, но полноценной стратегии с удобным пользовательским разрешением конфликтов пока нет.

Расширенные просмотрщики файлов на desktop
Не закрыт “полный набор” форматов (PDF/media/docs) с качественными fallback-состояниями.

Наблюдаемость production-уровня
Часть логирования сделана, но не доведены метрики, трассировка, дашборды/алерты.

Полное тестовое покрытие reliability
Не завершены e2e/load/security тесты на массовую синхронизацию и стрессовые сценарии.

Production-ready релизный контур
Остаются финальные релизные гейты: стабильные CI-прогоны, проверка recovery-сценариев, полноценная документация/runbook под прод.

## 0. Назначенные пункты (контроль)
- [x] Утвердить архитектуру монорепо
- [x] Поднять Auth REST API
- [x] Реализовать Signaling WebSocket
- [x] Внедрить криптографический модуль
- [x] Собрать Desktop приложение (MVP)
- [ ] Реализовать P2P синхронизацию end-to-end для всех сценариев (добавлен conflict-copy для create при расхождении контента)
- [x] Сделать очередь sync-задач
- [x] Собрать Mobile PWA (MVP)
- [x] Реализовать CLI codemate
- [x] Добавить sharing репозиториев (MVP)
- [ ] Покрыть систему тестами на уровне integration/e2e/load/security
- [ ] Подготовить релиз и документацию production-уровня

## 1. Завершено
- [x] Монорепо и базовая архитектура: apps/server, apps/desktop, apps/mobile, apps/cli, packages/crypto
- [x] Auth API: register/login/refresh/devices/revoke
- [x] JWT + bcrypt + базовая валидация payload
- [x] Signaling: register/find/offer/answer/ice
- [x] Desktop: SQLite, CRUD, избранное, корзина, поиск, очередь синка
- [x] Desktop: базовый WebRTC data channel
- [x] Mobile: PWA scaffold + Dexie + базовая навигация
- [x] CLI: init/status/add/commit/log + login/logout/whoami + create/list/share/clone + push/pull/sync
- [x] Repo API: create/list/share/members/keys + push/pull/snapshot
- [x] Документация: architecture, API reference, deployment, release checklist, tz coverage report
- [x] Базовые тесты: crypto, cli smoke, encrypted sync flow
- [x] Mobile auth alignment: login/register/logout, refresh, devices/revoke, backend health + server URL control

## 2. В работе (критический путь)
- [x] Server hardening: строгие лимиты на тяжелые endpoints и более точный rate-limit keying (усилен для pull/snapshot + query validation)
- [x] Encrypted sync end-to-end: покрыты create/rename/favorite/trash/restore/delete через encrypted sync packets
- [x] Encrypted sync robustness (часть): идемпотентность при повторной доставке create packet (retry/replay)
- [x] Repo transport robustness (часть): push защищен от non-fast-forward (409 + headHash), добавлен интеграционный тест
- [ ] Repo transport robustness (остаток): полноценная стратегия merge/rebase и UI-конфликты (CLI уже обрабатывает non-fast-forward с подсказкой и auto-pull в sync)
- [x] Интеграционные тесты auth + repos + signaling
- [x] Security coverage (часть): интеграционный тест auth rate-limit (429 + headers + credential keying)

## 3. Не завершено (по ТЗ)
- [x] Полная ротация ключей при revoke/add device через все слои (добавлены /auth/keys/rotate, revoke+rotate, rewrap-repo-keys, rewrap-all-repos и add-device orchestration)
- [x] Mobile: share-menu import/export, camera capture, biometric auth (добавлены production fallback-потоки и device compatibility matrix)
- [x] Mobile: авторизация выровнена с desktop/server (session persistence, refresh fallback, devices/revoke, remote repos)
- [ ] Desktop viewers: расширенные форматы (PDF/media + page-view для DOCX/ODT/ODS/ODP/PPTX/XLSX/RTF + table-view для CSV/XLSX с переключением sheet + notebook-view для text/code; legacy DOC и часть форматов остаются в fallback, добавлен download fallback)
- [ ] UX конфликтов синхронизации в UI (добавлены conflict/failed индикаторы, retry, ручной resolve conflict-copy и desktop compare original-vs-conflict; остается полноценный merge flow)
- [x] Desktop shell UI: перенос account/devices/queue/logs из правой панели в модальные окна, вызов через верхние action-кнопки; строка поиска перенесена в центральный блок
- [ ] Наблюдаемость: структурные логи + метрики + трассировка ошибок (частично: request-id, JSON request/error logs, unified 404/error payloads)
- [ ] Нагрузочные и security тесты на массовую синхронизацию
- [x] Desktop sync processor: базовый retry/backoff для stale syncing задач + авто-возврат в pending

## 4. Ближайший спринт
- [x] Дожать server hardening и зафиксировать в тестах
- [x] Добавить интеграционный сценарий конфликтного push (non-fast-forward)
- [x] Добавить интеграционные тесты на snapshot ACL-ошибки и edge-cases валидации pull/snapshot/push-цепочки
- [x] Реализовать retry/backoff в desktop sync processor и покрыть unit-тестом
- [x] Синхронизировать README/release docs под фактический статус и ограничения
