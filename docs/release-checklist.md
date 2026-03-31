# Release Checklist

## 1. Build and Runtime Checks

- [x] Install dependencies: `npm install`
- [x] Run tests: `npm test`
- [ ] Run server smoke test: `npm run start:server`
- [ ] Run desktop smoke test: `npm run start:desktop`
- [ ] Run mobile build: `npm run build -w @codemate/mobile`
- [ ] Run mobile preview smoke test: `npm run preview -w @codemate/mobile`

## 2. Security and Data

- [x] JWT auth implemented
- [x] Device management endpoints implemented
- [x] Client crypto package implemented (RSA/AES/wrapping)
- [ ] keytar integration for desktop secure secret storage
- [ ] End-to-end encrypted file transfer enforced in sync pipeline
- [ ] Key rotation workflow fully wired through UI + CLI + server

## 3. Repository Sharing

- [x] Repo create/list/share API
- [x] Repo access table and memberships
- [x] Wrapped key envelope APIs
- [x] Server-side repository object storage / commit object transport (MVP)
- [ ] Full clone from server commit history (snapshot clone is available)

## 4. Quality Gates

- [x] Unit tests for crypto
- [x] CLI smoke test
- [x] Integration tests for auth + repos + sharing (+ snapshot ACL + non-fast-forward push)
- [ ] E2E tests desktop <-> mobile sync
- [ ] Conflict resolution E2E tests

## 5. Release Artifacts

- [x] Architecture notes
- [x] README quickstart
- [x] This checklist
- [x] Deployment guide for production
- [x] API reference (markdown)
- [x] Versioned release notes
