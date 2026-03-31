# API Reference (Current)

Base URL (production): https://server.codematedrive.website
Base URL (local dev): http://localhost:4000

## Health

- GET /health

## Auth

- POST /auth/register
- POST /auth/login
- POST /auth/refresh
- GET /auth/devices
- POST /auth/devices/revoke
- POST /auth/keys/rotate

`POST /auth/devices/revoke` supports optional atomic key rotation:

```json
{
	"deviceId": "owner-laptop",
	"rotateKeys": {
		"publicKey": "-----BEGIN PUBLIC KEY-----...",
		"encryptedPrivateKey": "{...}"
	}
}
```

When `rotateKeys` is present, server revokes the device, increments `keyVersion`, and invalidates refresh sessions.

Auth header for protected endpoints:

- Authorization: Bearer <accessToken>

## Repositories

- GET /repos
- POST /repos
- POST /repos/share
- GET /repos/:name/members
- POST /repos/:name/keys/bulk
- GET /repos/:name/keys?fileId=<fileId>
- POST /repos/:name/push
- GET /repos/:name/pull?since=<commitHash>&includeBlobs=1
- GET /repos/:name/snapshot?hash=<commitHash>

## WebSocket Signaling

Path: /ws

Message types:

- register
- find
- device_online
- find_complete
- offer
- answer
- ice-candidate
- error
