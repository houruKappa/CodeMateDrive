const assert = require("node:assert/strict");
const test = require("node:test");
const { spawn } = require("node:child_process");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { WebSocket } = require("ws");

const workspaceRoot = path.resolve(__dirname, "..");

function randomPort() {
    return 4700 + Math.floor(Math.random() * 900);
}

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function stopServerProcess(server) {
    return new Promise((resolve) => {
        if (!server || server.killed) {
            resolve();
            return;
        }

        const done = () => resolve();
        server.once("exit", done);
        server.kill();
        setTimeout(done, 1500);
    });
}

async function waitForHealth(baseUrl) {
    for (let i = 0; i < 50; i += 1) {
        try {
            const response = await fetch(`${baseUrl}/health`);
            if (response.ok) {
                return;
            }
        } catch (error) {
            // ignore and retry while server starts
        }
        await delay(100);
    }

    throw new Error("Server did not become healthy in time");
}

function createApiClient(baseUrl) {
    return async function api(pathname, { method = "GET", token, body } = {}) {
        const headers = { "content-type": "application/json" };
        if (token) {
            headers.authorization = `Bearer ${token}`;
        }

        const doFetch = async () => {
            return fetch(`${baseUrl}${pathname}`, {
                method,
                headers,
                body: body ? JSON.stringify(body) : undefined
            });
        };

        let response;
        try {
            response = await doFetch();
        } catch (error) {
            const code = error?.cause?.code || error?.code;
            const isTransient = code === "ECONNRESET" || code === "ECONNREFUSED";
            if (!isTransient) {
                throw error;
            }
            await delay(120);
            response = await doFetch();
        }

        let parsed = null;
        const text = await response.text();
        if (text) {
            parsed = JSON.parse(text);
        }

        return { status: response.status, body: parsed };
    };
}

async function waitForMessage(ws, predicate, timeoutMs = 7000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error("WebSocket message timeout"));
        }, timeoutMs);

        const onMessage = (raw) => {
            let parsed;
            try {
                parsed = JSON.parse(String(raw));
            } catch (_error) {
                return;
            }

            if (!predicate(parsed)) {
                return;
            }

            clearTimeout(timer);
            ws.off("message", onMessage);
            resolve(parsed);
        };

        ws.on("message", onMessage);
    });
}

test("server integration: auth + repos + signaling", { timeout: 30_000 }, async () => {
    const port = randomPort();
    const dbPath = path.join(os.tmpdir(), `codemate-server-test-${Date.now()}-${Math.random()}.db`);
    const baseUrl = `http://127.0.0.1:${port}`;

    const server = spawn(process.execPath, ["apps/server/src/index.js"], {
        cwd: workspaceRoot,
        env: {
            ...process.env,
            PORT: String(port),
            DB_PATH: dbPath,
            RATE_LIMIT_MAX: "500",
            AUTH_RATE_LIMIT_MAX: "500"
        },
        stdio: "pipe"
    });

    try {
        await waitForHealth(baseUrl);
        const api = createApiClient(baseUrl);

        const healthResponse = await fetch(`${baseUrl}/health`);
        assert.equal(healthResponse.status, 200);
        assert.ok(healthResponse.headers.get("x-request-id"));

        const missingRoute = await api("/does-not-exist");
        assert.equal(missingRoute.status, 404);
        assert.equal(missingRoute.body.error, "Not found");
        assert.ok(typeof missingRoute.body.requestId === "string");

        const ownerRegister = await api("/auth/register", {
            method: "POST",
            body: {
                email: "owner@example.com",
                password: "StrongPass123!",
                publicKey: "PUBKEY_OWNER_".repeat(8),
                encryptedPrivateKey: "ENCKEY_OWNER_".repeat(8),
                deviceId: "owner-desktop",
                deviceName: "Owner Desktop"
            }
        });

        assert.equal(ownerRegister.status, 201);
        assert.ok(ownerRegister.body.accessToken);

        const collaboratorRegister = await api("/auth/register", {
            method: "POST",
            body: {
                email: "collab@example.com",
                password: "StrongPass123!",
                publicKey: "PUBKEY_COLLAB_".repeat(8),
                encryptedPrivateKey: "ENCKEY_COLLAB_".repeat(8),
                deviceId: "collab-phone",
                deviceName: "Collab Phone"
            }
        });

        assert.equal(collaboratorRegister.status, 201);

        const ownerToken = ownerRegister.body.accessToken;
        const collabToken = collaboratorRegister.body.accessToken;

        const rotateKeysResult = await api("/auth/keys/rotate", {
            method: "POST",
            token: ownerToken,
            body: {
                publicKey: "PUBKEY_OWNER_ROTATED_".repeat(8),
                encryptedPrivateKey: "ENCKEY_OWNER_ROTATED_".repeat(8)
            }
        });

        assert.equal(rotateKeysResult.status, 200);
        assert.equal(rotateKeysResult.body.ok, true);
        assert.equal(rotateKeysResult.body.keyVersion, 2);

        const staleRefreshAfterRotate = await api("/auth/refresh", {
            method: "POST",
            body: { refreshToken: ownerRegister.body.refreshToken }
        });
        assert.equal(staleRefreshAfterRotate.status, 401);

        const loginAfterRotate = await api("/auth/login", {
            method: "POST",
            body: {
                email: "owner@example.com",
                password: "StrongPass123!",
                deviceId: "owner-desktop",
                deviceName: "Owner Desktop"
            }
        });
        assert.equal(loginAfterRotate.status, 200);
        assert.equal(loginAfterRotate.body.keyVersion, 2);

        const ownerLaptopLogin = await api("/auth/login", {
            method: "POST",
            body: {
                email: "owner@example.com",
                password: "StrongPass123!",
                deviceId: "owner-laptop",
                deviceName: "Owner Laptop"
            }
        });
        assert.equal(ownerLaptopLogin.status, 200);

        const revokeAndRotate = await api("/auth/devices/revoke", {
            method: "POST",
            token: loginAfterRotate.body.accessToken,
            body: {
                deviceId: "owner-laptop",
                rotateKeys: {
                    publicKey: "PUBKEY_OWNER_ROTATED_AGAIN_".repeat(8),
                    encryptedPrivateKey: "ENCKEY_OWNER_ROTATED_AGAIN_".repeat(8)
                }
            }
        });
        assert.equal(revokeAndRotate.status, 200);
        assert.equal(revokeAndRotate.body.rotatedKeys, true);
        assert.equal(revokeAndRotate.body.keyVersion, 3);

        const staleRefreshAfterRevokeRotate = await api("/auth/refresh", {
            method: "POST",
            body: { refreshToken: ownerLaptopLogin.body.refreshToken }
        });
        assert.equal(staleRefreshAfterRevokeRotate.status, 401);

        const loginAfterRevokeRotate = await api("/auth/login", {
            method: "POST",
            body: {
                email: "owner@example.com",
                password: "StrongPass123!",
                deviceId: "owner-desktop",
                deviceName: "Owner Desktop"
            }
        });
        assert.equal(loginAfterRevokeRotate.status, 200);
        assert.equal(loginAfterRevokeRotate.body.keyVersion, 3);

        const createRepo = await api("/repos", {
            method: "POST",
            token: ownerToken,
            body: { name: "team-sync" }
        });

        assert.equal(createRepo.status, 201);
        assert.equal(createRepo.body.repo.name, "team-sync");

        const snapshotDeniedBeforeShare = await api("/repos/team-sync/snapshot", {
            token: collabToken
        });
        assert.equal(snapshotDeniedBeforeShare.status, 403);

        const shareRepo = await api("/repos/share", {
            method: "POST",
            token: ownerToken,
            body: { name: "team-sync", email: "collab@example.com" }
        });

        assert.equal(shareRepo.status, 200);
        assert.equal(shareRepo.body.sharedWith, "collab@example.com");

        const collabRepos = await api("/repos", { token: collabToken });
        assert.equal(collabRepos.status, 200);
        assert.ok(collabRepos.body.repos.some((repo) => repo.name === "team-sync"));

        const pushResult = await api("/repos/team-sync/push", {
            method: "POST",
            token: ownerToken,
            body: {
                blobs: [
                    {
                        blobHash: "blob-1",
                        contentBase64: Buffer.from("hello team", "utf8").toString("base64")
                    }
                ],
                commits: [
                    {
                        hash: "commit-1",
                        parent: null,
                        author: "owner@example.com",
                        timestamp: new Date().toISOString(),
                        message: "init",
                        files: {
                            "docs/readme.txt": "blob-1"
                        }
                    }
                ]
            }
        });

        assert.equal(pushResult.status, 200);
        assert.equal(pushResult.body.writtenCommits, 1);

        const ownerSecondPush = await api("/repos/team-sync/push", {
            method: "POST",
            token: ownerToken,
            body: {
                blobs: [
                    {
                        blobHash: "blob-2",
                        contentBase64: Buffer.from("hello v2", "utf8").toString("base64")
                    }
                ],
                commits: [
                    {
                        hash: "commit-2",
                        parent: "commit-1",
                        author: "owner@example.com",
                        timestamp: new Date().toISOString(),
                        message: "owner update",
                        files: {
                            "docs/readme.txt": "blob-2"
                        }
                    }
                ]
            }
        });

        assert.equal(ownerSecondPush.status, 200);
        assert.equal(ownerSecondPush.body.headHash, "commit-2");

        const staleCollaboratorPush = await api("/repos/team-sync/push", {
            method: "POST",
            token: collabToken,
            body: {
                blobs: [
                    {
                        blobHash: "blob-collab",
                        contentBase64: Buffer.from("collab change", "utf8").toString("base64")
                    }
                ],
                commits: [
                    {
                        hash: "commit-collab-stale",
                        parent: "commit-1",
                        author: "collab@example.com",
                        timestamp: new Date().toISOString(),
                        message: "stale push",
                        files: {
                            "docs/readme.txt": "blob-collab"
                        }
                    }
                ]
            }
        });

        assert.equal(staleCollaboratorPush.status, 409);
        assert.equal(staleCollaboratorPush.body.headHash, "commit-2");

        const pullResult = await api("/repos/team-sync/pull", {
            token: collabToken
        });

        assert.equal(pullResult.status, 200);
        assert.equal(pullResult.body.headHash, "commit-2");
        assert.equal(pullResult.body.commits.length, 2);

        const snapshotAllowedAfterShare = await api("/repos/team-sync/snapshot", {
            token: collabToken
        });
        assert.equal(snapshotAllowedAfterShare.status, 200);
        assert.equal(snapshotAllowedAfterShare.body.hash, "commit-2");

        const snapshotUnknownHash = await api(
            "/repos/team-sync/snapshot?hash=missing-commit-hash",
            {
                token: collabToken
            }
        );
        assert.equal(snapshotUnknownHash.status, 200);
        assert.equal(snapshotUnknownHash.body.hash, null);
        assert.deepEqual(snapshotUnknownHash.body.files, {});

        const pullInvalidIncludeBlobs = await api(
            "/repos/team-sync/pull?includeBlobs=maybe",
            {
                token: collabToken
            }
        );
        assert.equal(pullInvalidIncludeBlobs.status, 400);

        const invalidChainPush = await api("/repos/team-sync/push", {
            method: "POST",
            token: ownerToken,
            body: {
                commits: [
                    {
                        hash: "commit-invalid-parent",
                        parent: "definitely-missing-parent",
                        author: "owner@example.com",
                        timestamp: new Date().toISOString(),
                        message: "invalid chain",
                        files: {
                            "docs/readme.txt": "blob-2"
                        }
                    }
                ],
                blobs: []
            }
        });
        assert.equal(invalidChainPush.status, 400);

        const wsA = new WebSocket(`${baseUrl.replace("http", "ws")}/ws`);
        const wsB = new WebSocket(`${baseUrl.replace("http", "ws")}/ws`);

        await Promise.all([
            new Promise((resolve) => wsA.once("open", resolve)),
            new Promise((resolve) => wsB.once("open", resolve))
        ]);

        wsA.send(
            JSON.stringify({
                type: "register",
                userId: String(ownerRegister.body.user.id),
                deviceId: "owner-desktop"
            })
        );
        wsB.send(
            JSON.stringify({
                type: "register",
                userId: String(ownerRegister.body.user.id),
                deviceId: "owner-phone"
            })
        );

        const aRegistered = await waitForMessage(wsA, (message) => message.type === "registered");
        const bRegistered = await waitForMessage(wsB, (message) => message.type === "registered");
        assert.equal(aRegistered.type, "registered");
        assert.equal(bRegistered.type, "registered");

        const deviceOnlinePromise = waitForMessage(
            wsA,
            (message) => message.type === "device_online" && message.deviceId === "owner-phone"
        );
        const findCompletePromise = waitForMessage(
            wsA,
            (message) => message.type === "find_complete"
        );

        wsA.send(
            JSON.stringify({
                type: "find",
                userId: String(ownerRegister.body.user.id)
            })
        );

        await Promise.all([deviceOnlinePromise, findCompletePromise]);

        wsA.close();
        wsB.close();
    } finally {
        await stopServerProcess(server);
        if (fs.existsSync(dbPath)) {
            fs.unlinkSync(dbPath);
        }
    }
});
