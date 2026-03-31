const fs = require("node:fs");
const path = require("node:path");
const { app, dialog, ipcMain } = require("electron");

function toFileBuffer(content) {
    const value = String(content || "");
    if (!value) {
        return Buffer.alloc(0);
    }

    if (value.startsWith("data:")) {
        const comma = value.indexOf(",");
        if (comma >= 0) {
            const payload = value.slice(comma + 1);
            try {
                return Buffer.from(payload, "base64");
            } catch (_error) {
                return Buffer.from(payload, "utf8");
            }
        }
    }

    return Buffer.from(value, "utf8");
}

function safeFileName(name, fallback = "codemate-file") {
    const cleaned = String(name || "")
        .replace(/[\\/:*?"<>|]/g, "_")
        .trim();
    return cleaned || fallback;
}

function registerIpcHandlers(filesService, signalingClient, authClient) {
    ipcMain.handle("files:list", async (_event, payload = {}) => {
        return filesService.list(payload.view, payload.search);
    });

    ipcMain.handle("files:create", async (_event, payload) => {
        return filesService.createItem(payload);
    });

    ipcMain.handle("files:get", async (_event, id) => {
        return filesService.getOne(Number(id));
    });

    ipcMain.handle("files:rename", async (_event, payload) => {
        return filesService.renameItem(Number(payload.id), payload.name);
    });

    ipcMain.handle("files:move", async (_event, payload) => {
        return filesService.moveItem(Number(payload.id), Number(payload.parentId || 1));
    });

    ipcMain.handle("files:favorite", async (_event, payload) => {
        return filesService.setFavorite(Number(payload.id), Boolean(payload.isFavorite));
    });

    ipcMain.handle("files:trash", async (_event, id) => {
        return filesService.moveToTrash(Number(id));
    });

    ipcMain.handle("files:restore", async (_event, id) => {
        return filesService.restore(Number(id));
    });

    ipcMain.handle("files:delete", async (_event, id) => {
        return filesService.hardDelete(Number(id));
    });

    ipcMain.handle("files:empty-trash", async () => {
        return filesService.emptyTrash();
    });

    ipcMain.handle("files:resolve-conflict", async (_event, payload) => {
        return filesService.resolveConflictCopy(Number(payload?.id), payload?.strategy || "promote");
    });

    ipcMain.handle("files:download", async (_event, payload) => {
        const file = filesService.getOne(Number(payload?.id));
        if (!file || file.type !== "file") {
            throw new Error("File not found");
        }

        const defaultPath = path.join(
            app.getPath("downloads"),
            safeFileName(file.name, `file-${file.id}`)
        );

        const result = await dialog.showSaveDialog({
            title: "Сохранить файл",
            defaultPath,
            buttonLabel: "Сохранить"
        });

        if (result.canceled || !result.filePath) {
            return { ok: false, canceled: true };
        }

        const bytes = toFileBuffer(file.content);
        await fs.promises.writeFile(result.filePath, bytes);
        return {
            ok: true,
            canceled: false,
            filePath: result.filePath
        };
    });

    ipcMain.handle("sync:list", async () => {
        return filesService.listSyncTasks();
    });

    ipcMain.handle("sync:set-status", async (_event, payload) => {
        return filesService.setSyncTaskStatus(
            Number(payload.id),
            payload.status,
            payload.errorMessage || null
        );
    });

    ipcMain.handle("sync:prepare-packet", async (_event, payload) => {
        return filesService.buildEncryptedSyncPacket(Number(payload?.taskId));
    });

    ipcMain.handle("sync:apply-packet", async (_event, payload) => {
        return filesService.applyEncryptedSyncPacket(payload?.packet || {});
    });

    ipcMain.handle("signaling:get-state", async () => {
        return signalingClient.getSnapshot();
    });

    ipcMain.handle("signaling:find", async () => {
        signalingClient.requestFind();
        return { ok: true };
    });

    ipcMain.handle("signaling:offer", async (_event, payload) => {
        return {
            ok: signalingClient.sendOffer(payload?.targetDeviceId, payload?.sdp)
        };
    });

    ipcMain.handle("signaling:answer", async (_event, payload) => {
        return {
            ok: signalingClient.sendAnswer(payload?.targetDeviceId, payload?.sdp)
        };
    });

    ipcMain.handle("signaling:ice", async (_event, payload) => {
        return {
            ok: signalingClient.sendIceCandidate(payload?.targetDeviceId, payload?.candidate)
        };
    });

    ipcMain.handle("auth:session", async () => {
        return authClient.getSession();
    });

    ipcMain.handle("auth:register", async (_event, payload) => {
        return authClient.register(payload || {});
    });

    ipcMain.handle("auth:login", async (_event, payload) => {
        return authClient.login(payload || {});
    });

    ipcMain.handle("auth:logout", async () => {
        return authClient.logout();
    });

    ipcMain.handle("auth:set-server-url", async (_event, payload) => {
        return authClient.setServerUrl(payload?.serverUrl);
    });

    ipcMain.handle("auth:ping-server", async () => {
        return authClient.pingServer();
    });

    ipcMain.handle("auth:devices", async () => {
        return authClient.listDevices();
    });

    ipcMain.handle("auth:revoke-device", async (_event, payload) => {
        return authClient.revokeDevice(payload?.deviceId);
    });

    async function syncFilesWithCloud() {
        const snapshot = filesService.exportSnapshot();
        const merged = await authClient.syncDriveSnapshot(snapshot, "desktop");
        const hasSnapshot = Boolean(merged?.updatedAt) || (Array.isArray(merged?.items) && merged.items.length > 0);
        if (!hasSnapshot) {
            return {
                ok: true,
                importedCount: 0,
                changedCount: 0,
                updatedAt: null,
                source: null,
                empty: true
            };
        }

        const imported = filesService.importSnapshot(merged?.items || []);
        return {
            ok: true,
            importedCount: Number(imported?.importedCount || 0),
            changedCount: Number(imported?.changedCount || 0),
            mergedCount: Number(merged?.count || 0),
            updatedAt: merged?.updatedAt || null,
            source: merged?.source || null,
            empty: false
        };
    }

    ipcMain.handle("cloud:sync-files", async () => syncFilesWithCloud());

    ipcMain.handle("cloud:push-files", async () => syncFilesWithCloud());

    ipcMain.handle("cloud:pull-files", async () => syncFilesWithCloud());
}

module.exports = { registerIpcHandlers };
