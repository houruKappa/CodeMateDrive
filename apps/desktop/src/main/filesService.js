const { createHash } = require("crypto");
const {
    encryptBytesAesGcm,
    decryptBytesAesGcm
} = require("../../../../packages/crypto/src");

function createFilesService(db, options = {}) {
    function ownerKey() {
        const raw = typeof options.getOwnerKey === "function" ? options.getOwnerKey() : null;
        const normalized = String(raw || "").trim();
        return normalized || "guest:default";
    }

    function runInTransaction(work) {
        db.exec("BEGIN IMMEDIATE");
        try {
            const result = work();
            db.exec("COMMIT");
            return result;
        } catch (error) {
            try {
                db.exec("ROLLBACK");
            } catch (_rollbackError) {
                // Ignore rollback failures and rethrow original error.
            }
            throw error;
        }
    }

    const listAllStmt = db.prepare(
        `SELECT id, name, type, parent_id as parentId, is_favorite as isFavorite, is_deleted as isDeleted, content, updated_at as updatedAt
     FROM files
     WHERE id <> 1 AND owner_key = ?
     ORDER BY type DESC, name ASC`
    );

    const listRecentStmt = db.prepare(
        `SELECT id, name, type, parent_id as parentId, is_favorite as isFavorite, is_deleted as isDeleted, content, updated_at as updatedAt
     FROM files
      WHERE id <> 1 AND owner_key = ? AND is_deleted = 0
     ORDER BY datetime(updated_at) DESC
     LIMIT 30`
    );

    const listFavoritesStmt = db.prepare(
        `SELECT id, name, type, parent_id as parentId, is_favorite as isFavorite, is_deleted as isDeleted, content, updated_at as updatedAt
     FROM files
      WHERE id <> 1 AND owner_key = ? AND is_deleted = 0 AND is_favorite = 1
     ORDER BY name ASC`
    );

    const listTrashStmt = db.prepare(
        `SELECT id, name, type, parent_id as parentId, is_favorite as isFavorite, is_deleted as isDeleted, content, updated_at as updatedAt
     FROM files
      WHERE id <> 1 AND owner_key = ? AND is_deleted = 1
     ORDER BY datetime(updated_at) DESC`
    );

    const listActiveStmt = db.prepare(
        `SELECT id, name, type, parent_id as parentId, is_favorite as isFavorite, is_deleted as isDeleted, content, updated_at as updatedAt
     FROM files
      WHERE id <> 1 AND owner_key = ? AND is_deleted = 0
     ORDER BY type DESC, name ASC`
    );

    const getByIdStmt = db.prepare(
        `SELECT id, name, type, parent_id as parentId, is_favorite as isFavorite, is_deleted as isDeleted, content, updated_at as updatedAt
      FROM files WHERE id = ? AND owner_key = ?`
    );

    const createStmt = db.prepare(
        `INSERT INTO files (owner_key, name, type, parent_id, content, updated_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))`
    );

    const renameStmt = db.prepare(
        `UPDATE files SET name = ?, updated_at = datetime('now') WHERE id = ? AND owner_key = ?`
    );

    const moveStmt = db.prepare(
        `UPDATE files SET parent_id = ?, updated_at = datetime('now') WHERE id = ? AND owner_key = ?`
    );

    const favoriteStmt = db.prepare(
        `UPDATE files SET is_favorite = ?, updated_at = datetime('now') WHERE id = ? AND owner_key = ?`
    );

    const moveToTrashStmt = db.prepare(
        `UPDATE files SET is_deleted = 1, updated_at = datetime('now') WHERE id = ? AND owner_key = ?`
    );

    const restoreStmt = db.prepare(
        `UPDATE files SET is_deleted = 0, updated_at = datetime('now') WHERE id = ? AND owner_key = ?`
    );

    const hardDeleteStmt = db.prepare("DELETE FROM files WHERE id = ? AND owner_key = ?");

    const insertSyncTaskStmt = db.prepare(
        `INSERT INTO sync_tasks (owner_key, entity_type, entity_id, action, payload, status, updated_at)
      VALUES (?, ?, ?, ?, ?, 'pending', datetime('now'))`
    );

    const listSyncTasksStmt = db.prepare(
        `SELECT id, entity_type as entityType, entity_id as entityId, action, payload, status, error_message as errorMessage, created_at as createdAt, updated_at as updatedAt
     FROM sync_tasks
      WHERE owner_key = ?
     ORDER BY datetime(created_at) DESC
     LIMIT 100`
    );

    const getSyncTaskByIdStmt = db.prepare(
        `SELECT id, entity_type as entityType, entity_id as entityId, action, payload, status, created_at as createdAt
      FROM sync_tasks WHERE id = ? AND owner_key = ?`
    );

    const findByNameTypeStmt = db.prepare(
        `SELECT id, name, type, parent_id as parentId, is_favorite as isFavorite, is_deleted as isDeleted, content, updated_at as updatedAt
     FROM files
      WHERE owner_key = ? AND name = ? AND type = ? AND is_deleted = 0
     ORDER BY id DESC
     LIMIT 1`
    );

    const findByNameTypeAnyStmt = db.prepare(
        `SELECT id, name, type, parent_id as parentId, is_favorite as isFavorite, is_deleted as isDeleted, content, updated_at as updatedAt
     FROM files
      WHERE owner_key = ? AND name = ? AND type = ?
     ORDER BY id DESC
     LIMIT 1`
    );

    const updateFileContentStmt = db.prepare(
        `UPDATE files
     SET content = ?, updated_at = datetime('now')
      WHERE id = ? AND owner_key = ?`
    );

    const updateFileDeletedFlagStmt = db.prepare(
        `UPDATE files
     SET is_deleted = ?, updated_at = datetime('now')
      WHERE id = ? AND owner_key = ?`
    );

    const updateFileFavoriteFlagStmt = db.prepare(
        `UPDATE files
     SET is_favorite = ?, updated_at = datetime('now')
      WHERE id = ? AND owner_key = ?`
    );

    const updateSyncTaskStatusStmt = db.prepare(
        `UPDATE sync_tasks
     SET status = ?, error_message = ?, updated_at = datetime('now')
      WHERE id = ? AND owner_key = ?`
    );

    const clearOwnerFilesStmt = db.prepare(
        `DELETE FROM files WHERE id <> 1 AND owner_key = ?`
    );

    const clearOwnerSyncTasksStmt = db.prepare(
        `DELETE FROM sync_tasks WHERE owner_key = ?`
    );

    const insertImportedItemStmt = db.prepare(
        `INSERT INTO files (owner_key, name, type, parent_id, is_favorite, is_deleted, content, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    function splitNameAndExt(name) {
        const trimmed = String(name || "").trim();
        const lastDot = trimmed.lastIndexOf(".");
        if (lastDot <= 0 || lastDot === trimmed.length - 1) {
            return { stem: trimmed, ext: "" };
        }
        return {
            stem: trimmed.slice(0, lastDot),
            ext: trimmed.slice(lastDot)
        };
    }

    function nextConflictName(originalName, type) {
        const scopedOwnerKey = ownerKey();
        const { stem, ext } = splitNameAndExt(originalName);
        const safeStem = stem || "file";

        for (let i = 1; i <= 2000; i += 1) {
            const candidate = `${safeStem}.conflict-${i}${ext}`;
            const exists = normalize(findByNameTypeAnyStmt.get(scopedOwnerKey, candidate, type));
            if (!exists) {
                return candidate;
            }
        }

        return `${safeStem}.conflict-${Date.now()}${ext}`;
    }

    function extractConflictBaseName(name) {
        const value = String(name || "").trim();
        const match = value.match(/^(.*)\.conflict-\d+(\.[^.]*)?$/);
        if (!match) {
            return null;
        }
        return `${match[1]}${match[2] || ""}`;
    }

    function pushSyncTask(action, entityId, payload) {
        insertSyncTaskStmt.run(ownerKey(), "file", entityId, action, JSON.stringify(payload || {}));
    }

    function syncSharedKey() {
        return createHash("sha256").update("codemate-sync-shared-key-v1").digest();
    }

    function normalize(row) {
        if (!row) return row;
        return {
            ...row,
            isFavorite: Boolean(row.isFavorite),
            isDeleted: Boolean(row.isDeleted)
        };
    }

    function matchesSearch(itemName, search) {
        const name = String(itemName || "").toLowerCase();
        const needle = String(search || "").toLowerCase().trim();
        if (!needle) {
            return true;
        }

        // Pattern search by extension, e.g. *.png
        if (needle.startsWith("*.") && needle.length > 2) {
            return name.endsWith(`.${needle.slice(2)}`);
        }

        // Exact filename query with extension, e.g. photo.png
        if (/^[^*?\s]+\.[^*?\s]+$/.test(needle)) {
            return name === needle;
        }

        return name.includes(needle);
    }

    function list(view, search = "") {
        const scopedOwnerKey = ownerKey();
        let items;
        if (view === "recent") {
            items = listRecentStmt.all(scopedOwnerKey);
        } else if (view === "favorites") {
            items = listFavoritesStmt.all(scopedOwnerKey);
        } else if (view === "trash") {
            items = listTrashStmt.all(scopedOwnerKey);
        } else if (view === "all") {
            items = listAllStmt.all(scopedOwnerKey);
        } else {
            items = listActiveStmt.all(scopedOwnerKey);
        }

        const normalized = items.map(normalize);
        if (!search || typeof search !== "string") {
            return normalized;
        }

        const needle = search.toLowerCase().trim();
        if (!needle) {
            return normalized;
        }

        return normalized.filter((item) => matchesSearch(item.name, needle));
    }

    function createItem(payload) {
        const scopedOwnerKey = ownerKey();
        const type = payload?.type === "folder" ? "folder" : "file";
        const name = (payload?.name || "").trim();
        const content = type === "file" ? payload?.content || "" : null;

        if (!name) {
            throw new Error("Name is required");
        }

        const parentId = Number(payload?.parentId || 1);
        const result = createStmt.run(scopedOwnerKey, name, type, parentId, content);
        const nextItem = normalize(getByIdStmt.get(result.lastInsertRowid, scopedOwnerKey));
        pushSyncTask("create", nextItem.id, {
            type,
            name,
            parentId,
            content: type === "file" ? content : null
        });
        return nextItem;
    }

    function renameItem(id, name) {
        const scopedOwnerKey = ownerKey();
        const trimmed = (name || "").trim();
        if (!trimmed) {
            throw new Error("Name is required");
        }

        const before = normalize(getByIdStmt.get(id, scopedOwnerKey));
        if (!before) {
            throw new Error("File not found");
        }

        renameStmt.run(trimmed, id, scopedOwnerKey);
        const nextItem = normalize(getByIdStmt.get(id, scopedOwnerKey));
        pushSyncTask("rename", nextItem.id, {
            previousName: before.name,
            name: trimmed,
            type: before.type
        });
        return nextItem;
    }

    function moveItem(id, parentId) {
        const scopedOwnerKey = ownerKey();
        const nextParentId = Number(parentId || 1);
        const before = normalize(getByIdStmt.get(id, scopedOwnerKey));
        if (!before) {
            throw new Error("File not found");
        }

        if (before.id === nextParentId) {
            throw new Error("Cannot move item into itself");
        }

        if (nextParentId !== 1) {
            const targetParent = normalize(getByIdStmt.get(nextParentId, scopedOwnerKey));
            if (!targetParent || targetParent.type !== "folder") {
                throw new Error("Target folder not found");
            }
        }

        moveStmt.run(nextParentId, id, scopedOwnerKey);
        const nextItem = normalize(getByIdStmt.get(id, scopedOwnerKey));
        pushSyncTask("move", nextItem.id, {
            name: before.name,
            type: before.type,
            parentId: nextParentId
        });
        return nextItem;
    }

    function setFavorite(id, isFavorite) {
        const scopedOwnerKey = ownerKey();
        const before = normalize(getByIdStmt.get(id, scopedOwnerKey));
        if (!before) {
            throw new Error("File not found");
        }

        favoriteStmt.run(isFavorite ? 1 : 0, id, scopedOwnerKey);
        const nextItem = normalize(getByIdStmt.get(id, scopedOwnerKey));
        pushSyncTask("favorite", nextItem.id, {
            name: before.name,
            type: before.type,
            isFavorite: nextItem.isFavorite
        });
        return nextItem;
    }

    function moveToTrash(id) {
        const scopedOwnerKey = ownerKey();
        const before = normalize(getByIdStmt.get(id, scopedOwnerKey));
        if (!before) {
            throw new Error("File not found");
        }

        moveToTrashStmt.run(id, scopedOwnerKey);
        const nextItem = normalize(getByIdStmt.get(id, scopedOwnerKey));
        pushSyncTask("trash", nextItem.id, {
            name: before.name,
            type: before.type
        });
        return nextItem;
    }

    function restore(id) {
        const scopedOwnerKey = ownerKey();
        const before = normalize(getByIdStmt.get(id, scopedOwnerKey));
        if (!before) {
            throw new Error("File not found");
        }

        restoreStmt.run(id, scopedOwnerKey);
        const nextItem = normalize(getByIdStmt.get(id, scopedOwnerKey));
        pushSyncTask("restore", nextItem.id, {
            name: before.name,
            type: before.type
        });
        return nextItem;
    }

    function hardDelete(id) {
        const scopedOwnerKey = ownerKey();
        const before = normalize(getByIdStmt.get(id, scopedOwnerKey));
        if (!before) {
            return { ok: true };
        }

        pushSyncTask("delete", id, {
            name: before.name,
            type: before.type
        });
        hardDeleteStmt.run(id, scopedOwnerKey);
        return { ok: true };
    }

    function emptyTrash() {
        const scopedOwnerKey = ownerKey();
        const trashItems = listTrashStmt.all(scopedOwnerKey).map(normalize);
        for (const item of trashItems) {
            pushSyncTask("delete", item.id, {
                name: item.name,
                type: item.type
            });
            hardDeleteStmt.run(item.id, scopedOwnerKey);
        }

        return {
            ok: true,
            removedCount: trashItems.length
        };
    }

    function getOne(id) {
        return normalize(getByIdStmt.get(id, ownerKey()));
    }

    function listSyncTasks() {
        return listSyncTasksStmt.all(ownerKey()).map((task) => ({
            ...task,
            payload: task.payload ? JSON.parse(task.payload) : null
        }));
    }

    function setSyncTaskStatus(id, status, errorMessage = null) {
        updateSyncTaskStatusStmt.run(status, errorMessage, id, ownerKey());
        return { ok: true };
    }

    function buildEncryptedSyncPacket(taskId) {
        const task = getSyncTaskByIdStmt.get(Number(taskId), ownerKey());
        if (!task) {
            throw new Error("Sync task not found");
        }

        const payload = task.payload ? JSON.parse(task.payload) : {};
        const envelope = {
            version: 1,
            kind: "file-sync",
            taskId: task.id,
            action: task.action,
            entityType: task.entityType,
            entityId: task.entityId,
            payload,
            createdAt: new Date().toISOString()
        };

        const encrypted = encryptBytesAesGcm(
            Buffer.from(JSON.stringify(envelope), "utf8"),
            syncSharedKey()
        );

        return {
            version: 1,
            algorithm: encrypted.algorithm,
            iv: encrypted.iv,
            tag: encrypted.tag,
            ciphertext: encrypted.ciphertext
        };
    }

    function applyEncryptedSyncPacket(packet) {
        const scopedOwnerKey = ownerKey();
        const decrypted = decryptBytesAesGcm(
            {
                iv: packet?.iv,
                tag: packet?.tag,
                ciphertext: packet?.ciphertext
            },
            syncSharedKey()
        );

        const message = JSON.parse(decrypted.toString("utf8"));
        if (message.kind !== "file-sync") {
            throw new Error("Unsupported packet kind");
        }

        if (message.action === "create") {
            const incoming = message.payload || {};
            const name = String(incoming.name || "").trim();
            const type = incoming.type === "folder" ? "folder" : "file";
            const parentId = Number(incoming.parentId || 1);
            const content = type === "file" ? String(incoming.content || "") : null;

            if (!name) {
                throw new Error("Incoming create packet has empty name");
            }

            const existing = normalize(findByNameTypeStmt.get(scopedOwnerKey, name, type));
            if (existing) {
                if (type === "file" && String(existing.content || "") !== content) {
                    const conflictName = nextConflictName(name, type);
                    const result = createStmt.run(scopedOwnerKey, conflictName, type, parentId, content);
                    return {
                        ok: true,
                        action: "create",
                        mode: "conflict-copy",
                        fileId: result.lastInsertRowid,
                        conflictName
                    };
                }
                return { ok: true, action: "create", mode: "updated", fileId: existing.id };
            }

            const result = createStmt.run(scopedOwnerKey, name, type, parentId, content);
            return {
                ok: true,
                action: "create",
                mode: "created",
                fileId: result.lastInsertRowid
            };
        }

        if (message.action === "rename") {
            const incoming = message.payload || {};
            const nextName = String(incoming.name || "").trim();
            const previousName = String(incoming.previousName || "").trim();
            const type = incoming.type === "folder" ? "folder" : "file";

            if (!nextName) {
                throw new Error("Incoming rename packet has empty name");
            }

            const target = normalize(
                previousName
                    ? findByNameTypeStmt.get(scopedOwnerKey, previousName, type)
                    : findByNameTypeStmt.get(scopedOwnerKey, nextName, type)
            );

            if (!target) {
                return { ok: true, action: "rename", mode: "ignored" };
            }

            renameStmt.run(nextName, target.id, scopedOwnerKey);
            return { ok: true, action: "rename", mode: "updated", fileId: target.id };
        }

        if (message.action === "move") {
            const incoming = message.payload || {};
            const name = String(incoming.name || "").trim();
            const type = incoming.type === "folder" ? "folder" : "file";
            const parentId = Number(incoming.parentId || 1);

            if (!name) {
                throw new Error("Incoming move packet has empty name");
            }

            const target = normalize(findByNameTypeAnyStmt.get(scopedOwnerKey, name, type));
            if (!target) {
                return { ok: true, action: "move", mode: "ignored" };
            }

            moveStmt.run(parentId, target.id, scopedOwnerKey);
            return { ok: true, action: "move", mode: "updated", fileId: target.id };
        }

        if (message.action === "favorite") {
            const incoming = message.payload || {};
            const name = String(incoming.name || "").trim();
            const type = incoming.type === "folder" ? "folder" : "file";
            const isFavorite = Boolean(incoming.isFavorite);

            if (!name) {
                throw new Error("Incoming favorite packet has empty name");
            }

            const target = normalize(findByNameTypeAnyStmt.get(scopedOwnerKey, name, type));
            if (!target) {
                return { ok: true, action: "favorite", mode: "ignored" };
            }

            updateFileFavoriteFlagStmt.run(isFavorite ? 1 : 0, target.id, scopedOwnerKey);
            return { ok: true, action: "favorite", mode: "updated", fileId: target.id };
        }

        if (message.action === "trash") {
            const incoming = message.payload || {};
            const name = String(incoming.name || "").trim();
            const type = incoming.type === "folder" ? "folder" : "file";

            if (!name) {
                throw new Error("Incoming trash packet has empty name");
            }

            const target = normalize(findByNameTypeAnyStmt.get(scopedOwnerKey, name, type));
            if (!target) {
                return { ok: true, action: "trash", mode: "ignored" };
            }

            updateFileDeletedFlagStmt.run(1, target.id, scopedOwnerKey);
            return { ok: true, action: "trash", mode: "updated", fileId: target.id };
        }

        if (message.action === "restore") {
            const incoming = message.payload || {};
            const name = String(incoming.name || "").trim();
            const type = incoming.type === "folder" ? "folder" : "file";

            if (!name) {
                throw new Error("Incoming restore packet has empty name");
            }

            const target = normalize(findByNameTypeAnyStmt.get(scopedOwnerKey, name, type));
            if (!target) {
                return { ok: true, action: "restore", mode: "ignored" };
            }

            updateFileDeletedFlagStmt.run(0, target.id, scopedOwnerKey);
            return { ok: true, action: "restore", mode: "updated", fileId: target.id };
        }

        if (message.action === "delete") {
            const incoming = message.payload || {};
            const name = String(incoming.name || "").trim();
            const type = incoming.type === "folder" ? "folder" : "file";

            if (!name) {
                throw new Error("Incoming delete packet has empty name");
            }

            const target = normalize(findByNameTypeAnyStmt.get(scopedOwnerKey, name, type));
            if (!target) {
                return { ok: true, action: "delete", mode: "ignored" };
            }

            hardDeleteStmt.run(target.id, scopedOwnerKey);
            return { ok: true, action: "delete", mode: "updated", fileId: target.id };
        }

        return { ok: true, action: message.action, mode: "ignored" };
    }

    function resolveConflictCopy(id, strategy = "promote") {
        const scopedOwnerKey = ownerKey();
        const conflict = normalize(getByIdStmt.get(Number(id), scopedOwnerKey));
        if (!conflict || conflict.type !== "file") {
            throw new Error("Conflict file not found");
        }

        const baseName = extractConflictBaseName(conflict.name);
        if (!baseName) {
            throw new Error("Selected file is not a conflict copy");
        }

        const normalizedStrategy = String(strategy || "promote").trim().toLowerCase();
        if (!["promote", "discard"].includes(normalizedStrategy)) {
            throw new Error("Unsupported resolve strategy");
        }

        if (normalizedStrategy === "discard") {
            hardDeleteStmt.run(conflict.id, scopedOwnerKey);
            return {
                ok: true,
                mode: "discarded",
                baseName,
                removedId: conflict.id
            };
        }

        const content = String(conflict.content || "");
        const original = normalize(findByNameTypeAnyStmt.get(scopedOwnerKey, baseName, "file"));
        let targetId;

        if (original) {
            updateFileContentStmt.run(content, original.id, scopedOwnerKey);
            if (original.isDeleted) {
                updateFileDeletedFlagStmt.run(0, original.id, scopedOwnerKey);
            }
            targetId = original.id;
        } else {
            const created = createStmt.run(scopedOwnerKey, baseName, "file", Number(conflict.parentId || 1), content);
            targetId = created.lastInsertRowid;
        }

        hardDeleteStmt.run(conflict.id, scopedOwnerKey);

        return {
            ok: true,
            mode: "promoted",
            baseName,
            targetId,
            removedId: conflict.id
        };
    }

    function normalizePath(value) {
        return String(value || "")
            .trim()
            .replace(/\\+/g, "/")
            .replace(/^\/+|\/+$/g, "");
    }

    function splitPath(pathValue) {
        const normalized = normalizePath(pathValue);
        if (!normalized) {
            return [];
        }
        return normalized.split("/").filter(Boolean);
    }

    function buildRowPathResolver(rows) {
        const byId = new Map(rows.map((row) => [Number(row.id), row]));
        const cache = new Map();

        function resolvePath(row) {
            const rowId = Number(row?.id || 0);
            if (rowId > 0 && cache.has(rowId)) {
                return cache.get(rowId);
            }

            const name = String(row?.name || "").trim();
            const parentId = Number(row?.parentId || 1);
            let path = name;

            if (parentId !== 1) {
                const parent = byId.get(parentId);
                if (parent && parent.type === "folder") {
                    const parentPath = resolvePath(parent);
                    path = parentPath ? `${parentPath}/${name}` : name;
                }
            }

            path = normalizePath(path);
            if (rowId > 0) {
                cache.set(rowId, path);
            }
            return path;
        }

        return resolvePath;
    }

    function checksumForContent(content) {
        return createHash("sha256").update(String(content || ""), "utf8").digest("hex");
    }

    function exportSnapshot() {
        const scopedOwnerKey = ownerKey();
        const rows = listActiveStmt.all(scopedOwnerKey).map(normalize);
        const resolvePath = buildRowPathResolver(rows);

        return rows.map((row) => {
            const type = row.type === "folder" ? "folder" : "file";
            const content = type === "folder" ? "" : String(row.content || "");
            const checksum = type === "folder" ? "" : checksumForContent(content);
            const path = resolvePath(row);

            return {
                path,
                name: String(row.name || ""),
                type,
                content,
                checksum,
                isFavorite: Boolean(row.isFavorite),
                isDeleted: Boolean(row.isDeleted),
                updatedAt: row.updatedAt || new Date().toISOString()
            };
        });
    }

    function importSnapshot(items = []) {
        const scopedOwnerKey = ownerKey();
        const normalizedItems = Array.isArray(items)
            ? items
                .map((item) => {
                    const explicitPath = normalizePath(item?.path || "");
                    const fallbackName = String(item?.name || "").trim();
                    const path = explicitPath || normalizePath(fallbackName);
                    const parts = splitPath(path);
                    const name = parts.length > 0 ? parts[parts.length - 1] : fallbackName;
                    const type = item?.type === "folder" ? "folder" : "file";
                    const content = type === "folder" ? "" : String(item?.content || "");
                    const checksum = String(item?.checksum || "").trim() || (type === "file" ? checksumForContent(content) : "");

                    return {
                        path,
                        name,
                        type,
                        content,
                        checksum,
                        isFavorite: item?.isFavorite ? 1 : 0,
                        isDeleted: item?.isDeleted ? 1 : 0,
                        updatedAt: String(item?.updatedAt || new Date().toISOString())
                    };
                })
                .filter((item) => item.path.length > 0 && item.name.length > 0)
            : [];

        const existingRows = listAllStmt.all(scopedOwnerKey).map(normalize);
        const resolveExistingPath = buildRowPathResolver(existingRows);
        const existingByKey = new Map();
        for (const row of existingRows) {
            const rowPath = resolveExistingPath(row);
            existingByKey.set(`${row.type}:${rowPath}`, row);
        }

        const touchedKeys = new Set();
        let changedCount = 0;

        const folders = normalizedItems
            .filter((item) => item.type === "folder")
            .sort((a, b) => splitPath(a.path).length - splitPath(b.path).length || a.path.localeCompare(b.path));
        const files = normalizedItems.filter((item) => item.type === "file");

        const folderIdByPath = new Map([["", 1]]);

        function ensureFolder(pathValue, sample) {
            const normalizedPath = normalizePath(pathValue);
            if (!normalizedPath) {
                return 1;
            }
            if (folderIdByPath.has(normalizedPath)) {
                return folderIdByPath.get(normalizedPath);
            }

            const parts = splitPath(normalizedPath);
            const parentPath = parts.slice(0, -1).join("/");
            const folderName = parts[parts.length - 1] || "Folder";
            const parentId = ensureFolder(parentPath, null);
            const key = `folder:${normalizedPath}`;
            const existing = existingByKey.get(key);

            if (existing) {
                if (String(existing.name || "") !== folderName) {
                    renameStmt.run(folderName, existing.id, scopedOwnerKey);
                    changedCount += 1;
                }
                if (Number(existing.parentId || 1) !== parentId) {
                    moveStmt.run(parentId, existing.id, scopedOwnerKey);
                    changedCount += 1;
                }

                const nextFavorite = sample?.isFavorite ? 1 : 0;
                const nextDeleted = sample?.isDeleted ? 1 : 0;
                if (Number(existing.isFavorite ? 1 : 0) !== nextFavorite) {
                    favoriteStmt.run(nextFavorite, existing.id, scopedOwnerKey);
                    changedCount += 1;
                }
                if (Number(existing.isDeleted ? 1 : 0) !== nextDeleted) {
                    updateFileDeletedFlagStmt.run(nextDeleted, existing.id, scopedOwnerKey);
                    changedCount += 1;
                }

                folderIdByPath.set(normalizedPath, Number(existing.id));
                touchedKeys.add(key);
                return Number(existing.id);
            }

            const inserted = insertImportedItemStmt.run(
                scopedOwnerKey,
                folderName,
                "folder",
                parentId,
                sample?.isFavorite ? 1 : 0,
                sample?.isDeleted ? 1 : 0,
                null,
                sample?.updatedAt || new Date().toISOString()
            );
            const nextId = Number(inserted.lastInsertRowid);
            changedCount += 1;
            folderIdByPath.set(normalizedPath, nextId);
            touchedKeys.add(key);
            return nextId;
        }

        runInTransaction(() => {
            clearOwnerSyncTasksStmt.run(scopedOwnerKey);

            for (const folder of folders) {
                ensureFolder(folder.path, folder);
            }

            for (const file of files) {
                const parts = splitPath(file.path);
                const parentPath = parts.slice(0, -1).join("/");
                const fileName = parts[parts.length - 1] || file.name;
                const parentId = ensureFolder(parentPath, null);
                const key = `file:${file.path}`;
                const existing = existingByKey.get(key);

                if (existing) {
                    const currentChecksum = checksumForContent(String(existing.content || ""));
                    if (currentChecksum !== file.checksum) {
                        updateFileContentStmt.run(file.content, existing.id, scopedOwnerKey);
                        changedCount += 1;
                    }

                    if (String(existing.name || "") !== fileName) {
                        renameStmt.run(fileName, existing.id, scopedOwnerKey);
                        changedCount += 1;
                    }
                    if (Number(existing.parentId || 1) !== parentId) {
                        moveStmt.run(parentId, existing.id, scopedOwnerKey);
                        changedCount += 1;
                    }

                    const nextFavorite = file.isFavorite ? 1 : 0;
                    const nextDeleted = file.isDeleted ? 1 : 0;
                    if (Number(existing.isFavorite ? 1 : 0) !== nextFavorite) {
                        favoriteStmt.run(nextFavorite, existing.id, scopedOwnerKey);
                        changedCount += 1;
                    }
                    if (Number(existing.isDeleted ? 1 : 0) !== nextDeleted) {
                        updateFileDeletedFlagStmt.run(nextDeleted, existing.id, scopedOwnerKey);
                        changedCount += 1;
                    }

                    touchedKeys.add(key);
                    continue;
                }

                insertImportedItemStmt.run(
                    scopedOwnerKey,
                    fileName,
                    "file",
                    parentId,
                    file.isFavorite ? 1 : 0,
                    file.isDeleted ? 1 : 0,
                    file.content,
                    file.updatedAt
                );
                changedCount += 1;
                touchedKeys.add(key);
            }

            for (const existing of existingRows) {
                const rowPath = resolveExistingPath(existing);
                const key = `${existing.type}:${rowPath}`;
                if (!touchedKeys.has(key)) {
                    hardDeleteStmt.run(existing.id, scopedOwnerKey);
                    changedCount += 1;
                }
            }
        });
        return { ok: true, importedCount: normalizedItems.length, changedCount };
    }

    return {
        list,
        createItem,
        renameItem,
        moveItem,
        setFavorite,
        moveToTrash,
        restore,
        hardDelete,
        emptyTrash,
        getOne,
        listSyncTasks,
        setSyncTaskStatus,
        buildEncryptedSyncPacket,
        applyEncryptedSyncPacket,
        resolveConflictCopy,
        exportSnapshot,
        importSnapshot
    };
}

module.exports = { createFilesService };
