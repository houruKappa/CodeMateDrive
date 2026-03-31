const assert = require("node:assert/strict");
const test = require("node:test");
const { spawn } = require("node:child_process");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

const workspaceRoot = path.resolve(__dirname, "..");

function randomPort() {
    return 5600 + Math.floor(Math.random() * 900);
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
        } catch (_error) {
            // Ignore startup races while server boots.
        }
        await delay(100);
    }

    throw new Error("Server did not become healthy in time");
}

async function postJson(baseUrl, pathname, body) {
    const response = await fetch(`${baseUrl}${pathname}`, {
        method: "POST",
        headers: {
            "content-type": "application/json"
        },
        body: JSON.stringify(body)
    });

    const payload = await response.json().catch(() => ({}));

    return {
        status: response.status,
        body: payload,
        headers: response.headers
    };
}

test("server security: auth limiter throttles repeated credential attempts", { timeout: 20_000 }, async () => {
    const port = randomPort();
    const dbPath = path.join(os.tmpdir(), `codemate-server-security-${Date.now()}-${Math.random()}.db`);
    const baseUrl = `http://127.0.0.1:${port}`;

    const server = spawn(process.execPath, ["apps/server/src/index.js"], {
        cwd: workspaceRoot,
        env: {
            ...process.env,
            PORT: String(port),
            DB_PATH: dbPath,
            RATE_LIMIT_MAX: "500",
            AUTH_RATE_LIMIT_WINDOW_MS: "60000",
            AUTH_RATE_LIMIT_MAX: "2"
        },
        stdio: "pipe"
    });

    try {
        await waitForHealth(baseUrl);

        const firstAttempt = await postJson(baseUrl, "/auth/login", {
            email: "unknown@example.com",
            password: "bad-pass-1",
            deviceId: "attacker-device",
            deviceName: "Attacker Device"
        });

        assert.equal(firstAttempt.status, 401);
        assert.equal(firstAttempt.body.error, "Invalid credentials");

        const secondAttempt = await postJson(baseUrl, "/auth/login", {
            email: "unknown@example.com",
            password: "bad-pass-2",
            deviceId: "attacker-device",
            deviceName: "Attacker Device"
        });

        assert.equal(secondAttempt.status, 401);
        assert.equal(secondAttempt.body.error, "Invalid credentials");

        const blockedAttempt = await postJson(baseUrl, "/auth/login", {
            email: "unknown@example.com",
            password: "bad-pass-3",
            deviceId: "attacker-device",
            deviceName: "Attacker Device"
        });

        assert.equal(blockedAttempt.status, 429);
        assert.equal(blockedAttempt.body.error, "Too many requests");
        assert.equal(blockedAttempt.headers.get("x-ratelimit-limit"), "2");
        assert.equal(blockedAttempt.headers.get("retry-after"), "60");

        const independentCredentialAttempt = await postJson(baseUrl, "/auth/login", {
            email: "other@example.com",
            password: "bad-pass-3",
            deviceId: "attacker-device",
            deviceName: "Attacker Device"
        });

        assert.equal(independentCredentialAttempt.status, 401);
        assert.equal(independentCredentialAttempt.body.error, "Invalid credentials");
    } finally {
        await stopServerProcess(server);
        if (fs.existsSync(dbPath)) {
            fs.unlinkSync(dbPath);
        }
    }
});
