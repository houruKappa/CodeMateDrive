const { app, BrowserWindow } = require("electron");
const path = require("path");
const { spawn } = require("node:child_process");
const { openDb } = require("./db");
const { createFilesService } = require("./filesService");
const { registerIpcHandlers } = require("./ipc");
const { SignalingClient } = require("./signalingClient");
const { SyncProcessor } = require("./syncProcessor");
const { AuthClient } = require("./authClient");

let db;
let mainWindow;
let signalingClient;
let syncProcessor;
let authClient;
let embeddedServerProcess = null;
const DEFAULT_REMOTE_SERVER_URL = "https://server.codematedrive.website";
const DEFAULT_LOCAL_SERVER_URL = "http://127.0.0.1:4000";

function toWebSocketUrl(serverUrl) {
    const normalized = String(serverUrl || DEFAULT_REMOTE_SERVER_URL).replace(/\/$/, "");
    if (normalized.startsWith("https://")) {
        return normalized.replace("https://", "wss://") + "/ws";
    }
    if (normalized.startsWith("http://")) {
        return normalized.replace("http://", "ws://") + "/ws";
    }
    return "wss://server.codematedrive.website/ws";
}

function signalingIdentityFromSession(session, fallbackDeviceId) {
    if (session?.authenticated && session?.user?.id) {
        return {
            userId: String(session.user.id),
            deviceId: String(session.deviceId || fallbackDeviceId)
        };
    }

    return {
        userId: "guest-user",
        deviceId: String(fallbackDeviceId)
    };
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1280,
        height: 800,
        webPreferences: {
            preload: path.join(__dirname, "../preload/index.js")
        }
    });

    mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
}

function parseUrlSafe(value) {
    try {
        return new URL(String(value || ""));
    } catch (_error) {
        return null;
    }
}

function isLocalLoopbackServer(serverUrl) {
    const parsed = parseUrlSafe(serverUrl);
    if (!parsed) {
        return false;
    }

    return ["localhost", "127.0.0.1"].includes(parsed.hostname);
}

async function pingHealth(serverUrl, timeoutMs = 1200) {
    const parsed = parseUrlSafe(serverUrl);
    if (!parsed) {
        return false;
    }

    const healthUrl = `${parsed.origin}/health`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(healthUrl, { signal: controller.signal });
        return response.ok;
    } catch (_error) {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

async function ensureLocalServerReady(serverUrl) {
    if (!isLocalLoopbackServer(serverUrl)) {
        return;
    }

    const healthy = await pingHealth(serverUrl);
    if (healthy) {
        return;
    }

    const autoStartEnabled = process.env.CODEMATE_AUTO_START_SERVER !== "0";
    const isDevRuntime = !app.isPackaged || process.env.NODE_ENV !== "production";
    if (!autoStartEnabled || !isDevRuntime) {
        return;
    }

    const parsed = parseUrlSafe(serverUrl);
    const desiredPort = parsed?.port ? Number(parsed.port) : 4000;
    const workspaceRoot = path.resolve(__dirname, "../../../../");

    embeddedServerProcess = spawn(process.execPath, ["apps/server/src/index.js"], {
        cwd: workspaceRoot,
        env: {
            ...process.env,
            PORT: String(desiredPort)
        },
        stdio: "ignore",
        windowsHide: true
    });

    for (let i = 0; i < 30; i += 1) {
        if (await pingHealth(serverUrl, 900)) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
}

app.whenReady().then(async () => {
    db = openDb();
    const explicitServerUrl = process.env.CODEMATE_SERVER_URL;
    let serverUrl = explicitServerUrl || (app.isPackaged ? DEFAULT_REMOTE_SERVER_URL : DEFAULT_LOCAL_SERVER_URL);

    // In dev mode, default to local server but gracefully fall back to remote
    // when localhost backend isn't running.
    if (!explicitServerUrl && !app.isPackaged) {
        const localServerHealthy = await pingHealth(DEFAULT_LOCAL_SERVER_URL);
        if (!localServerHealthy) {
            serverUrl = DEFAULT_REMOTE_SERVER_URL;
        }
    }

    await ensureLocalServerReady(serverUrl);
    authClient = new AuthClient({
        serverUrl,
        fallbackServerUrl: DEFAULT_REMOTE_SERVER_URL,
        preserveProvidedServerUrl: Boolean(explicitServerUrl) || app.isPackaged
    });
    const filesService = createFilesService(db, {
        getOwnerKey: () => {
            const session = authClient?.getSession?.() || null;
            if (session?.authenticated && session?.user?.id) {
                return `user:${String(session.user.id)}`;
            }

            if (session?.deviceId) {
                return `guest:${String(session.deviceId)}`;
            }

            return "guest:default";
        }
    });

    signalingClient = new SignalingClient(toWebSocketUrl(serverUrl));
    signalingClient.onUpdate = (snapshot) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("signaling:update", snapshot);
        }
    };
    signalingClient.onSignal = (message) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("signaling:message", message);
        }
    };

    registerIpcHandlers(filesService, signalingClient, authClient);

    syncProcessor = new SyncProcessor(filesService);
    syncProcessor.start();

    createWindow();

    const deviceId = `desktop-${Math.random().toString(36).slice(2, 8)}`;
    const applyIdentity = (session) => {
        signalingClient.connect(signalingIdentityFromSession(session, deviceId));
    };

    authClient.onSessionChanged = (session) => {
        applyIdentity(session);
    };

    applyIdentity(authClient.getSession());

    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        app.quit();
    }
});

app.on("before-quit", () => {
    if (syncProcessor) {
        syncProcessor.stop();
    }

    if (signalingClient) {
        signalingClient.close();
    }

    if (db) {
        db.close();
    }

    if (authClient) {
        authClient.onSessionChanged = null;
    }

    if (embeddedServerProcess && !embeddedServerProcess.killed) {
        try {
            embeddedServerProcess.kill();
        } catch (_error) {
            // best-effort cleanup
        }
        embeddedServerProcess = null;
    }
});
