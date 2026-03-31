const assert = require("node:assert/strict");
const test = require("node:test");
const { spawn } = require("node:child_process");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

const workspaceRoot = path.resolve(__dirname, "..");

function randomPort() {
    return 7600 + Math.floor(Math.random() * 1000);
}

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(baseUrl, server) {
    for (let i = 0; i < 120; i += 1) {
        if (server && server.exitCode != null) {
            throw new Error(`Server exited before becoming healthy (exit=${server.exitCode})`);
        }

        try {
            const response = await fetch(`${baseUrl}/health`);
            if (response.ok) {
                return;
            }
        } catch (_error) {
            // Ignore transient startup errors while server is booting.
        }
        await delay(100);
    }

    throw new Error("Server did not become healthy in time");
}

async function requestJson(baseUrl, pathname, { method = "GET", token = null, body = null } = {}) {
    const headers = { "content-type": "application/json" };
    if (token) {
        headers.authorization = `Bearer ${token}`;
    }

    const response = await fetch(`${baseUrl}${pathname}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined
    });

    const payload = await response.json().catch(() => ({}));
    return { status: response.status, body: payload };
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

test("drive sync endpoint merges device snapshots and returns unified state", { timeout: 20_000 }, async () => {
    const port = randomPort();
    const dbPath = path.join(os.tmpdir(), `codemate-drive-snapshot-${Date.now()}-${Math.random()}.db`);
    const baseUrl = `http://127.0.0.1:${port}`;

    const server = spawn(process.execPath, ["apps/server/src/index.js"], {
        cwd: workspaceRoot,
        env: {
            ...process.env,
            PORT: String(port),
            DB_PATH: dbPath
        },
        stdio: "pipe"
    });

    try {
        await waitForHealth(baseUrl, server);

        const register = await requestJson(baseUrl, "/auth/register", {
            method: "POST",
            body: {
                email: "snapshot-user@example.com",
                password: "StrongPass123!",
                publicKey: "PUBKEY_".repeat(12),
                encryptedPrivateKey: "ENCRYPTED_PRIVATE_KEY_".repeat(10),
                deviceId: "snapshot-device",
                deviceName: "Snapshot Device"
            }
        });

        assert.equal(register.status, 201);
        assert.ok(register.body.accessToken);

        const token = register.body.accessToken;

        const firstSync = await requestJson(baseUrl, "/drive/sync", {
            method: "POST",
            token,
            body: {
                source: "desktop",
                deviceId: "desktop-device",
                items: [
                    {
                        path: "Docs/readme.md",
                        name: "readme.md",
                        type: "file",
                        content: "hello",
                        checksum: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
                        isFavorite: false,
                        isDeleted: false,
                        updatedAt: new Date().toISOString()
                    }
                ]
            }
        });

        assert.equal(firstSync.status, 200);
        assert.equal(firstSync.body.ok, true);
        assert.equal(firstSync.body.count, 1);

        const secondSync = await requestJson(baseUrl, "/drive/sync", {
            method: "POST",
            token,
            body: {
                source: "mobile",
                deviceId: "mobile-device",
                items: [
                    {
                        path: "Inbox/readme-copy.md",
                        name: "readme.md",
                        type: "file",
                        content: "hello",
                        checksum: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
                        isFavorite: false,
                        isDeleted: false,
                        updatedAt: new Date().toISOString()
                    },
                    {
                        path: "Inbox/mobile-only.txt",
                        name: "mobile-only.txt",
                        type: "file",
                        content: "from mobile",
                        checksum: "",
                        isFavorite: false,
                        isDeleted: false,
                        updatedAt: new Date().toISOString()
                    }
                ]
            }
        });

        assert.equal(secondSync.status, 200);
        assert.equal(secondSync.body.ok, true);
        assert.equal(secondSync.body.count, 2);
        assert.equal(secondSync.body.deviceSnapshots, 2);

        const pull = await requestJson(baseUrl, "/drive/snapshot", {
            method: "GET",
            token
        });

        assert.equal(pull.status, 200);
        assert.ok(Array.isArray(pull.body.items));
        assert.equal(pull.body.items.length, 2);

        const names = pull.body.items.map((item) => item.name).sort();
        assert.deepEqual(names, ["mobile-only.txt", "readme.md"]);
        assert.equal(String(pull.body.source || "").startsWith("sync:"), true);
    } finally {
        await stopServerProcess(server);
        if (fs.existsSync(dbPath)) {
            fs.unlinkSync(dbPath);
        }
    }
});

test("drive sync prunes stale same-source device snapshots", { timeout: 20_000 }, async () => {
    const port = randomPort();
    const dbPath = path.join(os.tmpdir(), `codemate-drive-sync-prune-${Date.now()}-${Math.random()}.db`);
    const baseUrl = `http://127.0.0.1:${port}`;

    const server = spawn(process.execPath, ["apps/server/src/index.js"], {
        cwd: workspaceRoot,
        env: {
            ...process.env,
            PORT: String(port),
            DB_PATH: dbPath
        },
        stdio: "pipe"
    });

    try {
        await waitForHealth(baseUrl, server);

        const register = await requestJson(baseUrl, "/auth/register", {
            method: "POST",
            body: {
                email: "snapshot-prune@example.com",
                password: "StrongPass123!",
                publicKey: "PUBKEY_".repeat(12),
                encryptedPrivateKey: "ENCRYPTED_PRIVATE_KEY_".repeat(10),
                deviceId: "desktop-a",
                deviceName: "Desktop A"
            }
        });

        assert.equal(register.status, 201);
        const token = register.body.accessToken;

        const desktopSyncA = await requestJson(baseUrl, "/drive/sync", {
            method: "POST",
            token,
            body: {
                source: "desktop",
                deviceId: "desktop-a",
                items: [
                    {
                        path: "legacy/old-file.txt",
                        name: "old-file.txt",
                        type: "file",
                        content: "old",
                        checksum: "",
                        isFavorite: false,
                        isDeleted: false,
                        updatedAt: new Date().toISOString()
                    }
                ]
            }
        });
        assert.equal(desktopSyncA.status, 200);

        const desktopSyncB = await requestJson(baseUrl, "/drive/sync", {
            method: "POST",
            token,
            body: {
                source: "desktop",
                deviceId: "desktop-b",
                items: [
                    {
                        path: "current/new-file.txt",
                        name: "new-file.txt",
                        type: "file",
                        content: "new",
                        checksum: "",
                        isFavorite: false,
                        isDeleted: false,
                        updatedAt: new Date().toISOString()
                    }
                ]
            }
        });
        assert.equal(desktopSyncB.status, 200);

        const pull = await requestJson(baseUrl, "/drive/snapshot", {
            method: "GET",
            token
        });

        assert.equal(pull.status, 200);
        const names = (pull.body.items || []).map((item) => item.name).sort();
        assert.deepEqual(names, ["new-file.txt"]);
    } finally {
        await stopServerProcess(server);
        if (fs.existsSync(dbPath)) {
            fs.unlinkSync(dbPath);
        }
    }
});
