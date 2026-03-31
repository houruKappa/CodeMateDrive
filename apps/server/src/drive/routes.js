const express = require("express");
const { createHash } = require("crypto");
const { db } = require("../db");
const { authMiddleware } = require("../auth/middleware");

const driveRouter = express.Router();
const DEVICE_SNAPSHOT_FRESH_MS = 15 * 60 * 1000;

driveRouter.use(authMiddleware);

const getSnapshotStmt = db.prepare(
    `SELECT snapshot_json as snapshotJson, updated_at as updatedAt
   FROM user_drive_snapshots
  WHERE user_id = ?`
);

const upsertSnapshotStmt = db.prepare(
    `INSERT INTO user_drive_snapshots (user_id, snapshot_json, updated_at)
  VALUES (?, ?, datetime('now'))
  ON CONFLICT(user_id)
  DO UPDATE SET snapshot_json = excluded.snapshot_json, updated_at = datetime('now')`
);

const listDeviceSnapshotsStmt = db.prepare(
    `SELECT device_id as deviceId, source, snapshot_json as snapshotJson, updated_at as updatedAt
     FROM user_device_snapshots
    WHERE user_id = ?
    ORDER BY datetime(updated_at) DESC`
);

const upsertDeviceSnapshotStmt = db.prepare(
    `INSERT INTO user_device_snapshots (user_id, device_id, source, snapshot_json, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id, device_id)
    DO UPDATE SET source = excluded.source, snapshot_json = excluded.snapshot_json, updated_at = datetime('now')`
);

const deleteOtherSourceDeviceSnapshotsStmt = db.prepare(
    `DELETE FROM user_device_snapshots
     WHERE user_id = ? AND source = ? AND device_id <> ?`
);

function normalizeDriveItems(items) {
    if (!Array.isArray(items)) {
        return [];
    }

    return items.slice(0, 5000).map((item) => ({
        id: Number(item?.id) || null,
        path: String(item?.path || "").trim(),
        name: String(item?.name || "").trim(),
        type: item?.type === "folder" ? "folder" : "file",
        parentId: item?.parentId == null ? null : Number(item.parentId) || null,
        content: item?.type === "folder" ? null : String(item?.content || ""),
        mimeType: item?.mimeType ? String(item.mimeType) : null,
        checksum: String(item?.checksum || "").trim(),
        isFavorite: Boolean(item?.isFavorite),
        isDeleted: Boolean(item?.isDeleted),
        updatedAt: String(item?.updatedAt || new Date().toISOString())
    })).filter((item) => item.name.length > 0 || item.path.length > 0);
}

function normalizePath(value) {
    return String(value || "")
        .trim()
        .replace(/\\+/g, "/")
        .replace(/^\/+|\/+$/g, "");
}

function splitFileName(name) {
    const value = String(name || "").trim();
    const dot = value.lastIndexOf(".");
    if (dot <= 0 || dot === value.length - 1) {
        return { stem: value || "file", ext: "" };
    }

    return {
        stem: value.slice(0, dot),
        ext: value.slice(dot)
    };
}

function checksumForFile(item) {
    const provided = String(item?.checksum || "").trim().toLowerCase();
    if (provided) {
        return provided;
    }

    const content = String(item?.content || "");
    return createHash("sha256").update(content, "utf8").digest("hex");
}

function parseUpdatedAt(value) {
    const raw = String(value || "");
    const normalized = raw.includes("T") ? raw : raw ? `${raw.replace(" ", "T")}Z` : "";
    const epoch = Date.parse(normalized);
    return Number.isNaN(epoch) ? 0 : epoch;
}

function mergeDuplicateItem(current, incoming) {
    const currentTs = parseUpdatedAt(current.updatedAt);
    const incomingTs = parseUpdatedAt(incoming.updatedAt);
    const preferred = incomingTs >= currentTs ? incoming : current;
    const fallback = preferred === incoming ? current : incoming;

    return {
        ...preferred,
        path: normalizePath(preferred.path || fallback.path || preferred.name || fallback.name),
        name: String(preferred.name || fallback.name || "file").trim(),
        mimeType: preferred.mimeType || fallback.mimeType || null,
        isFavorite: Boolean(preferred.isFavorite || fallback.isFavorite),
        isDeleted: Boolean(preferred.isDeleted || fallback.isDeleted),
        updatedAt: preferred.updatedAt || fallback.updatedAt || new Date().toISOString()
    };
}

function uniquePathForItem(item, usedKeys) {
    const type = item.type === "folder" ? "folder" : "file";
    const sourcePath = normalizePath(item.path || item.name);
    const baseParts = sourcePath.split("/").filter(Boolean);
    const baseName = String(item.name || "").trim()
        || (baseParts.length > 0 ? baseParts[baseParts.length - 1] : "file");
    const parentPath = baseParts.slice(0, -1).join("/");

    let candidateName = baseName;
    let candidatePath = normalizePath(parentPath ? `${parentPath}/${candidateName}` : candidateName);
    let key = `${type}:${candidatePath.toLowerCase()}`;
    if (!usedKeys.has(key)) {
        usedKeys.add(key);
        return { path: candidatePath, name: candidateName };
    }

    const { stem, ext } = splitFileName(baseName);
    for (let i = 1; i <= 1000; i += 1) {
        candidateName = type === "file"
            ? `${stem}.sync-merge-${i}${ext}`
            : `${stem}.sync-merge-${i}`;
        candidatePath = normalizePath(parentPath ? `${parentPath}/${candidateName}` : candidateName);
        key = `${type}:${candidatePath.toLowerCase()}`;
        if (!usedKeys.has(key)) {
            usedKeys.add(key);
            return { path: candidatePath, name: candidateName };
        }
    }

    const fallbackName = `${stem}-${Date.now()}${ext}`;
    const fallbackPath = normalizePath(parentPath ? `${parentPath}/${fallbackName}` : fallbackName);
    usedKeys.add(`${type}:${fallbackPath.toLowerCase()}`);
    return { path: fallbackPath, name: fallbackName };
}

function mergeSnapshotItems(existingItems, incomingItems) {
    const normalizedExisting = normalizeDriveItems(existingItems);
    const normalizedIncoming = normalizeDriveItems(incomingItems);
    const all = normalizedExisting.concat(normalizedIncoming);
    const signatureMap = new Map();

    for (const raw of all) {
        const type = raw.type === "folder" ? "folder" : "file";
        const path = normalizePath(raw.path || raw.name);
        const name = String(raw.name || path.split("/").pop() || "file").trim() || "file";
        const normalized = {
            ...raw,
            type,
            path,
            name,
            checksum: type === "file" ? checksumForFile(raw) : ""
        };

        const signature = type === "file"
            ? `file:${name.toLowerCase()}:${normalized.checksum}`
            : `folder:${path.toLowerCase() || name.toLowerCase()}`;

        const current = signatureMap.get(signature);
        if (!current) {
            signatureMap.set(signature, normalized);
            continue;
        }

        signatureMap.set(signature, mergeDuplicateItem(current, normalized));
    }

    const usedPathKeys = new Set();
    const merged = [];
    for (const item of signatureMap.values()) {
        const resolved = uniquePathForItem(item, usedPathKeys);
        merged.push({
            ...item,
            path: resolved.path,
            name: resolved.name
        });
    }

    merged.sort((a, b) => {
        if (a.type !== b.type) {
            return a.type === "folder" ? -1 : 1;
        }
        return String(a.path || "").localeCompare(String(b.path || ""));
    });

    return merged.slice(0, 10000);
}

function parseSnapshotItems(snapshotJson) {
    if (!snapshotJson) {
        return [];
    }

    try {
        const parsed = JSON.parse(snapshotJson);
        return normalizeDriveItems(parsed?.items || []);
    } catch (_error) {
        return [];
    }
}

function onlyActiveItems(items) {
    return normalizeDriveItems(items).filter((item) => !item.isDeleted);
}

function mergedSnapshotForUser(userId) {
    const canonicalRow = getSnapshotStmt.get(userId);
    const canonicalItems = onlyActiveItems(parseSnapshotItems(canonicalRow?.snapshotJson));
    const deviceRows = listDeviceSnapshotsStmt.all(userId);
    const now = Date.now();

    const freshDeviceRows = deviceRows.filter((row) => {
        const updatedAt = parseUpdatedAt(row?.updatedAt);
        if (!updatedAt) {
            return false;
        }
        return now - updatedAt <= DEVICE_SNAPSHOT_FRESH_MS;
    });

    let merged = freshDeviceRows.length > 0 ? [] : canonicalItems;
    for (const deviceRow of freshDeviceRows) {
        const items = onlyActiveItems(parseSnapshotItems(deviceRow?.snapshotJson));
        merged = mergeSnapshotItems(merged, items);
    }

    return {
        canonicalItems,
        merged,
        deviceRows: freshDeviceRows
    };
}

driveRouter.get("/snapshot", (req, res) => {
    const userId = Number(req.user?.userId || req.user?.sub || 0);
    if (!userId) {
        return res.status(401).json({ error: "Invalid user session" });
    }

    const row = getSnapshotStmt.get(userId);
    if (!row?.snapshotJson) {
        return res.json({ items: [], updatedAt: null });
    }

    try {
        const parsed = JSON.parse(row.snapshotJson);
        const items = normalizeDriveItems(parsed?.items || []);
        return res.json({
            items,
            updatedAt: row.updatedAt || null,
            source: parsed?.source || null
        });
    } catch (_error) {
        return res.json({ items: [], updatedAt: row.updatedAt || null });
    }
});

driveRouter.post("/snapshot", (req, res) => {
    const userId = Number(req.user?.userId || req.user?.sub || 0);
    if (!userId) {
        return res.status(401).json({ error: "Invalid user session" });
    }

    const incomingItems = onlyActiveItems(req.body?.items || []);
    let existingItems = [];
    const existingRow = getSnapshotStmt.get(userId);
    if (existingRow?.snapshotJson) {
        try {
            const parsed = JSON.parse(existingRow.snapshotJson);
            existingItems = normalizeDriveItems(parsed?.items || []);
        } catch (_error) {
            existingItems = [];
        }
    }

    const items = mergeSnapshotItems(existingItems, incomingItems);
    const source = String(req.body?.source || "unknown").slice(0, 64);
    const payload = JSON.stringify({
        source: `merged:${source}`,
        savedAt: new Date().toISOString(),
        items
    });

    upsertSnapshotStmt.run(userId, payload);

    return res.json({
        ok: true,
        count: items.length,
        incomingCount: incomingItems.length,
        previousCount: existingItems.length,
        updatedAt: new Date().toISOString()
    });
});

driveRouter.post("/sync", (req, res) => {
    const userId = Number(req.user?.userId || req.user?.sub || 0);
    if (!userId) {
        return res.status(401).json({ error: "Invalid user session" });
    }

    const source = String(req.body?.source || "unknown").slice(0, 64);
    const rawDeviceId = String(req.body?.deviceId || `${source}-unknown`).trim();
    const deviceId = rawDeviceId.slice(0, 128) || `${source}-unknown`;
    const incomingItems = onlyActiveItems(req.body?.items || []);

    const incomingPayload = JSON.stringify({
        source,
        savedAt: new Date().toISOString(),
        items: incomingItems
    });

    // Keep only one active snapshot per source (desktop/mobile) per account.
    // This prevents stale snapshots from rotated device IDs from resurrecting old files.
    deleteOtherSourceDeviceSnapshotsStmt.run(userId, source, deviceId);
    upsertDeviceSnapshotStmt.run(userId, deviceId, source, incomingPayload);

    const beforeMerge = mergedSnapshotForUser(userId);
    const mergedItems = beforeMerge.merged;
    const payload = JSON.stringify({
        source: `sync:${source}`,
        savedAt: new Date().toISOString(),
        items: mergedItems
    });

    upsertSnapshotStmt.run(userId, payload);

    return res.json({
        ok: true,
        items: mergedItems,
        count: mergedItems.length,
        incomingCount: incomingItems.length,
        previousCount: beforeMerge.canonicalItems.length,
        deviceSnapshots: beforeMerge.deviceRows.length,
        updatedAt: new Date().toISOString(),
        source: `sync:${source}`
    });
});

module.exports = { driveRouter };
