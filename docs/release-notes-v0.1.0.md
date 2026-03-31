# Release Notes v0.1.0

## Highlights

- Monorepo foundation with server, desktop, mobile, crypto package, and CLI.
- Auth + signaling server with JWT and WebSocket relay.
- Desktop MVP with SQLite file manager, sync queue, and WebRTC handshake MVP.
- Mobile PWA scaffold with Dexie offline data model and core tab navigation.
- CLI MVP with repository lifecycle commands, sharing/keys commands, and push/pull/sync transport.
- Repository push hardening: non-fast-forward pushes are rejected with 409 and headHash for client reconciliation.
- CLI conflict UX improved: `push` shows actionable non-fast-forward guidance, and `sync` performs pull fallback after conflict.
- Desktop sync processor now includes stale task timeout handling with exponential retry backoff.
- Encrypted sync create now preserves divergent local files by creating conflict-copy files instead of overwriting.
- Desktop UI now surfaces conflict-copy counts, failed sync tasks, and offers retry actions for failed queue items.
- Desktop conflict workflow now supports manual resolve actions: promote conflict copy to base file or discard it.
- Mobile advanced MVP added: import/export flows, camera capture, and biometric unlock (WebAuthn where supported).
- Auth key rotation endpoint added (`/auth/keys/rotate`) with CLI support via `codemate rotate-keys`.
- Device revoke now supports atomic key rotation in one request (`/auth/devices/revoke` + `rotateKeys`).
- CLI key-rotation pipeline extended with `revoke-device` and `rewrap-repo-keys` for envelope rewrap workflow.
- Refresh token issuance now uses per-session entropy to avoid collisions across rapid multi-device logins.
- Automated tests now include crypto, CLI smoke, encrypted sync flow, sync processor retry logic, and server integration.
- Server integration coverage expanded with snapshot edge-cases, pull query validation checks, and invalid commit-chain rejection.

## Included Components

- apps/server
- apps/desktop
- apps/mobile
- apps/cli
- packages/crypto

## Known Limitations

- Not all ТЗ scenarios are fully implemented end-to-end.
- Conflict-resolution workflow in GUI/CLI is still incomplete (server now enforces fast-forward only).
- Mobile advanced capabilities are implemented with capability-based fallbacks; final behavior remains browser/device dependent (see mobile device matrix).
- Production hardening and full integration/e2e suite are pending.

## Upgrade Notes

- Fresh install: run `npm install`
- Verify with: `npm test`
- Review env config in `apps/server/.env.example`
