# CodeMate Drive Production Readiness Plan

Updated: 2026-03-23

## P0 (Release Blockers)

1. Desktop authentication UX end-to-end
- Scope: register/login/logout, session restore, token refresh, device list/revoke in Desktop UI.
- Current state: in progress; desktop now has register/login/logout/session restore/device revoke UI and signaling identity follows auth session. Remaining gap is hardening and full e2e verification.
- ETA: 1-2 days.

2. Stable encrypted sync end-to-end (desktop <-> desktop, desktop <-> mobile)
- Scope: deterministic delivery, retries, idempotent apply, stale session recovery, conflict-state parity.
- Current state: partial; queue + packet flow exists, but full e2e guarantees are incomplete.
- ETA: 4-6 days.

3. Conflict resolution workflow (not only conflict-copy)
- Scope: compare/merge UX, source/target visibility, conflict history and explicit finalization.
- Current state: partial; conflict-copy with promote/discard exists.
- ETA: 3-5 days.

4. Key rotation full lifecycle (add-device + revoke-device orchestration)
- Scope: automatic rewrap orchestration across repositories and devices, safe rollback.
- Current state: partial; endpoints + CLI tools exist, automation incomplete.
- ETA: 3-4 days.

5. Reliability test gates
- Scope: non-flaky integration tests, e2e sync suite, baseline load and security checks.
- Current state: in progress; Node/Electron native ABI instability for better-sqlite3 is mitigated in test pipeline, integration suite is green locally. Remaining work is e2e/load/security expansion.
- ETA: 2-4 days.

## P1 (High Priority After P0)

1. Desktop OS integrations
- Scope: drag-and-drop in/out, better file import/export UX, native notifications.
- ETA: 2-3 days.

2. Rich file viewers
- Scope: PDF/image/media/doc preview quality and error fallback states.
- ETA: 3-4 days.

3. Observability hardening
- Scope: structured logs completion, metrics, health dashboards, alerting hooks.
- ETA: 2-3 days.

4. Mobile production validation matrix execution
- Scope: run and record matrix results on real devices, close feature fallback gaps.
- ETA: 2-3 days.

## P2 (Polish and Scale)

1. Performance optimization
- Scope: large repository operations, search responsiveness, UI virtualization.
- ETA: 2-4 days.

2. Release automation
- Scope: CI pipelines, artifact signing, release notes automation.
- ETA: 2-3 days.

3. Security hardening extras
- Scope: secret scanning, dependency policy, stricter auth/session policies.
- ETA: 2-3 days.

## Exit Criteria For Production Candidate

1. No P0 open items.
2. All integration and e2e tests pass in CI for 3 consecutive runs.
3. Desktop auth and sync happy-path + recovery-path validated manually.
4. Security checklist reviewed and signed off.
5. Deployment and rollback runbook verified.
