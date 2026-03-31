const express = require("express");
const { db } = require("../db");
const { authMiddleware } = require("../auth/middleware");
const { createRateLimit } = require("../middleware/rateLimit");
const {
    validateRepoCreate,
    validateRepoShare,
    validateRepoKeyBulk,
    validateRepoPush,
    validateRepoPullQuery,
    validateRepoSnapshotQuery
} = require("../middleware/validate");

const router = express.Router();

router.use(authMiddleware);

const reposWriteLimiter = createRateLimit({
    windowMs: 30_000,
    max: 60,
    keyPrefix: "repos-write",
    keyResolver: (req) => `${req.user?.userId || "anon"}:${req.params?.name || "all"}:${req.method}`
});

const reposHeavyLimiter = createRateLimit({
    windowMs: 60_000,
    max: 20,
    keyPrefix: "repos-heavy",
    keyResolver: (req) => `${req.user?.userId || "anon"}:${req.params?.name || "all"}:${req.method}`
});

const reposReadHeavyLimiter = createRateLimit({
    windowMs: 60_000,
    max: 40,
    keyPrefix: "repos-read-heavy",
    keyResolver: (req) => `${req.user?.userId || "anon"}:${req.params?.name || "all"}:${req.method}`
});

function normalizeRepoName(value) {
    const name = String(value || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-_]{1,63}$/.test(name)) {
        return null;
    }
    return name;
}

function repoNameFromParamsOr400(req, res) {
    const name = normalizeRepoName(req.params.name);
    if (!name) {
        res.status(400).json({ error: "Invalid repository name" });
        return null;
    }
    return name;
}

function canAccessRepo(repoId, userId) {
    const owner = db
        .prepare("SELECT id FROM repos WHERE id = ? AND owner_id = ?")
        .get(repoId, userId);
    if (owner) return true;

    const collaborator = db
        .prepare("SELECT id FROM repo_access WHERE repo_id = ? AND user_id = ?")
        .get(repoId, userId);

    return Boolean(collaborator);
}

function normalizeRepo(row) {
    if (!row) return null;
    return {
        id: row.id,
        name: row.name,
        ownerEmail: row.ownerEmail,
        role: row.role,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt
    };
}

function getRepoByName(name) {
    return db
        .prepare("SELECT id, owner_id as ownerId, name FROM repos WHERE name = ?")
        .get(name);
}

router.get("/", (req, res) => {
    const rows = db
        .prepare(
            `SELECT r.id, r.name, u.email as ownerEmail,
              CASE WHEN r.owner_id = ? THEN 'owner' ELSE 'collaborator' END as role,
              r.created_at as createdAt, r.updated_at as updatedAt
       FROM repos r
       JOIN users u ON u.id = r.owner_id
       LEFT JOIN repo_access ra ON ra.repo_id = r.id
       WHERE r.owner_id = ? OR ra.user_id = ?
       GROUP BY r.id
       ORDER BY datetime(r.updated_at) DESC`
        )
        .all(req.user.userId, req.user.userId, req.user.userId);

    return res.json({ repos: rows.map(normalizeRepo) });
});

router.post("/", reposWriteLimiter, (req, res) => {
    const validationError = validateRepoCreate(req.body);
    if (validationError) {
        return res.status(400).json({ error: validationError });
    }

    const name = String(req.body?.name || "").trim().toLowerCase();

    const exists = db.prepare("SELECT id FROM repos WHERE name = ?").get(name);
    if (exists) {
        return res.status(409).json({ error: "Repository already exists" });
    }

    const result = db
        .prepare(
            `INSERT INTO repos (owner_id, name, created_at, updated_at)
       VALUES (?, ?, datetime('now'), datetime('now'))`
        )
        .run(req.user.userId, name);

    const row = db
        .prepare(
            `SELECT r.id, r.name, u.email as ownerEmail,
              'owner' as role,
              r.created_at as createdAt, r.updated_at as updatedAt
       FROM repos r
       JOIN users u ON u.id = r.owner_id
       WHERE r.id = ?`
        )
        .get(result.lastInsertRowid);

    return res.status(201).json({ repo: normalizeRepo(row) });
});

router.post("/share", reposWriteLimiter, (req, res) => {
    const validationError = validateRepoShare(req.body);
    if (validationError) {
        return res.status(400).json({ error: validationError });
    }

    const name = String(req.body?.name || "").trim().toLowerCase();
    const email = String(req.body?.email || "").trim().toLowerCase();

    const repo = db
        .prepare("SELECT id, owner_id as ownerId, name FROM repos WHERE name = ?")
        .get(name);

    if (!repo) {
        return res.status(404).json({ error: "Repository not found" });
    }

    if (repo.ownerId !== req.user.userId) {
        return res.status(403).json({ error: "Only owner can share repository" });
    }

    const targetUser = db.prepare("SELECT id, email FROM users WHERE email = ?").get(email);
    if (!targetUser) {
        return res.status(404).json({ error: "User not found" });
    }

    db.prepare(
        `INSERT INTO repo_access (repo_id, user_id)
     VALUES (?, ?)
     ON CONFLICT(repo_id, user_id) DO NOTHING`
    ).run(repo.id, targetUser.id);

    db.prepare("UPDATE repos SET updated_at = datetime('now') WHERE id = ?").run(repo.id);

    const targetKey = db
        .prepare("SELECT public_key as publicKey FROM users WHERE id = ?")
        .get(targetUser.id);

    return res.json({
        ok: true,
        repo: repo.name,
        sharedWith: targetUser.email,
        targetPublicKey: targetKey?.publicKey || null
    });
});

router.get("/:name/members", (req, res) => {
    const name = repoNameFromParamsOr400(req, res);
    if (!name) {
        return;
    }
    const repo = db
        .prepare("SELECT id, owner_id as ownerId, name FROM repos WHERE name = ?")
        .get(name);

    if (!repo) {
        return res.status(404).json({ error: "Repository not found" });
    }

    if (!canAccessRepo(repo.id, req.user.userId)) {
        return res.status(403).json({ error: "Access denied" });
    }

    const members = db
        .prepare(
            `SELECT u.email, u.public_key as publicKey,
                            CASE
                                WHEN u.id = r.owner_id THEN 'owner'
                                ELSE 'collaborator'
                            END as role
             FROM repos r
             JOIN users u ON u.id = r.owner_id
             WHERE r.id = ?
             UNION ALL
             SELECT u.email, u.public_key as publicKey, 'collaborator' as role
             FROM repo_access ra
             JOIN users u ON u.id = ra.user_id
             WHERE ra.repo_id = ?
             ORDER BY role DESC, email ASC`
        )
        .all(repo.id, repo.id);

    return res.json({ repo: repo.name, members });
});

router.post("/:name/keys/bulk", reposHeavyLimiter, (req, res) => {
    const validationError = validateRepoKeyBulk(req.body);
    if (validationError) {
        return res.status(400).json({ error: validationError });
    }

    const name = repoNameFromParamsOr400(req, res);
    if (!name) {
        return;
    }
    const items = Array.isArray(req.body?.items) ? req.body.items : [];

    const repo = db
        .prepare("SELECT id, owner_id as ownerId, name FROM repos WHERE name = ?")
        .get(name);

    if (!repo) {
        return res.status(404).json({ error: "Repository not found" });
    }

    if (repo.ownerId !== req.user.userId) {
        return res.status(403).json({ error: "Only owner can upload wrapped keys" });
    }

    const upsert = db.prepare(
        `INSERT INTO repo_key_envelopes (repo_id, file_id, recipient_user_id, algorithm, wrapped_file_key, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(repo_id, file_id, recipient_user_id)
         DO UPDATE SET algorithm = excluded.algorithm,
                                     wrapped_file_key = excluded.wrapped_file_key,
                                     updated_at = datetime('now')`
    );

    const selectRecipient = db.prepare("SELECT id FROM users WHERE email = ?");
    let written = 0;

    const tx = db.transaction(() => {
        for (const item of items) {
            const fileId = String(item?.fileId || "").trim();
            const recipientEmail = String(item?.recipientEmail || "").trim().toLowerCase();
            const wrappedFileKey = String(item?.wrappedFileKey || "").trim();
            const algorithm = String(item?.algorithm || "RSA-OAEP-SHA256").trim();

            if (!fileId || !recipientEmail || !wrappedFileKey) {
                throw new Error("Each item must include fileId, recipientEmail, wrappedFileKey");
            }

            const recipient = selectRecipient.get(recipientEmail);
            if (!recipient) {
                throw new Error(`Recipient not found: ${recipientEmail}`);
            }

            const allowed =
                recipient.id === repo.ownerId ||
                db
                    .prepare("SELECT id FROM repo_access WHERE repo_id = ? AND user_id = ?")
                    .get(repo.id, recipient.id);

            if (!allowed) {
                throw new Error(`Recipient has no access: ${recipientEmail}`);
            }

            upsert.run(repo.id, fileId, recipient.id, algorithm, wrappedFileKey);
            written += 1;
        }
    });

    try {
        tx();
    } catch (error) {
        return res.status(400).json({ error: error.message || "Failed to write key envelopes" });
    }

    db.prepare("UPDATE repos SET updated_at = datetime('now') WHERE id = ?").run(repo.id);
    return res.json({ ok: true, repo: repo.name, written });
});

router.get("/:name/keys", (req, res) => {
    const name = repoNameFromParamsOr400(req, res);
    if (!name) {
        return;
    }
    const fileId = String(req.query.fileId || "").trim();

    if (!fileId) {
        return res.status(400).json({ error: "fileId query param is required" });
    }

    const repo = db
        .prepare("SELECT id, name FROM repos WHERE name = ?")
        .get(name);

    if (!repo) {
        return res.status(404).json({ error: "Repository not found" });
    }

    if (!canAccessRepo(repo.id, req.user.userId)) {
        return res.status(403).json({ error: "Access denied" });
    }

    const rows = db
        .prepare(
            `SELECT rke.file_id as fileId,
                            rke.algorithm,
                            rke.wrapped_file_key as wrappedFileKey,
                            u.email as recipientEmail,
                            rke.updated_at as updatedAt
             FROM repo_key_envelopes rke
             JOIN users u ON u.id = rke.recipient_user_id
             WHERE rke.repo_id = ?
                 AND rke.file_id = ?
                 AND rke.recipient_user_id = ?`
        )
        .all(repo.id, fileId, req.user.userId);

    return res.json({ repo: repo.name, fileId, keys: rows });
});

router.post("/:name/push", reposHeavyLimiter, (req, res) => {
    const validationError = validateRepoPush(req.body);
    if (validationError) {
        return res.status(400).json({ error: validationError });
    }

    const name = repoNameFromParamsOr400(req, res);
    if (!name) {
        return;
    }
    const commits = Array.isArray(req.body?.commits) ? req.body.commits : [];
    const blobs = Array.isArray(req.body?.blobs) ? req.body.blobs : [];

    const repo = getRepoByName(name);
    if (!repo) {
        return res.status(404).json({ error: "Repository not found" });
    }

    if (!canAccessRepo(repo.id, req.user.userId)) {
        return res.status(403).json({ error: "Access denied" });
    }

    const currentHead = db
        .prepare(
            `SELECT commit_hash as hash
             FROM repo_commits
             WHERE repo_id = ?
             ORDER BY datetime(created_at) DESC, id DESC
             LIMIT 1`
        )
        .get(repo.id);

    const existingRows = db
        .prepare("SELECT commit_hash as hash FROM repo_commits WHERE repo_id = ?")
        .all(repo.id);

    const existingHashes = new Set(existingRows.map((row) => row.hash));
    const knownHashes = new Set(existingHashes);
    const payloadHashes = new Set();
    let hasNewCommit = false;

    const upsertBlob = db.prepare(
        `INSERT INTO repo_blobs (repo_id, blob_hash, content_base64, created_at)
         VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(repo_id, blob_hash)
         DO UPDATE SET content_base64 = excluded.content_base64`
    );

    const upsertCommit = db.prepare(
        `INSERT INTO repo_commits (repo_id, commit_hash, parent_hash, author, timestamp, message, files_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(repo_id, commit_hash)
         DO NOTHING`
    );

    let writtenBlobs = 0;
    let writtenCommits = 0;

    let hasFirstNewCommitValidated = false;

    try {
        for (const commit of commits) {
            const commitHash = String(commit?.hash || "").trim();
            const parentHash = commit?.parent ? String(commit.parent).trim() : null;
            const author = String(commit?.author || "").trim();
            const timestamp = String(commit?.timestamp || "").trim();
            const message = String(commit?.message || "").trim();
            const files =
                commit?.files && typeof commit.files === "object" && !Array.isArray(commit.files)
                    ? commit.files
                    : null;

            if (!commitHash || !author || !timestamp || !message || !files) {
                throw new Error("Invalid commit payload");
            }

            if (payloadHashes.has(commitHash)) {
                throw new Error(`Duplicate commit hash in payload: ${commitHash}`);
            }
            payloadHashes.add(commitHash);

            const isNewCommit = !existingHashes.has(commitHash);
            if (!isNewCommit) {
                continue;
            }

            const knownParent = !parentHash || knownHashes.has(parentHash);
            if (!knownParent) {
                throw new Error(
                    `Unknown parent hash for commit ${commitHash}. Commits must be ordered by ancestry.`
                );
            }

            if (!hasFirstNewCommitValidated) {
                hasFirstNewCommitValidated = true;

                if (!currentHead?.hash && parentHash) {
                    return res.status(409).json({
                        error: "Push rejected: repository is empty but first commit parent is set",
                        headHash: null
                    });
                }

                if (currentHead?.hash && parentHash !== currentHead.hash) {
                    return res.status(409).json({
                        error: "Push rejected: non fast-forward. Pull latest changes before push.",
                        headHash: currentHead.hash
                    });
                }
            }

            hasNewCommit = true;
            knownHashes.add(commitHash);
        }
    } catch (error) {
        return res.status(400).json({ error: error.message || "Invalid push payload" });
    }

    const tx = db.transaction(() => {
        for (const blob of blobs) {
            const blobHash = String(blob?.blobHash || "").trim();
            const contentBase64 = String(blob?.contentBase64 || "").trim();
            if (!blobHash || !contentBase64) {
                throw new Error("Each blob requires blobHash and contentBase64");
            }
            upsertBlob.run(repo.id, blobHash, contentBase64);
            writtenBlobs += 1;
        }

        for (const commit of commits) {
            const commitHash = String(commit?.hash || "").trim();
            const parentHash = commit?.parent ? String(commit.parent).trim() : null;
            const author = String(commit?.author || "").trim();
            const timestamp = String(commit?.timestamp || "").trim();
            const message = String(commit?.message || "").trim();
            const files = commit.files;

            const result = upsertCommit.run(
                repo.id,
                commitHash,
                parentHash,
                author,
                timestamp,
                message,
                JSON.stringify(files)
            );
            if (result.changes > 0) {
                writtenCommits += 1;
            }
        }
    });

    try {
        tx();
    } catch (error) {
        return res.status(400).json({ error: error.message || "Invalid push payload" });
    }

    if (hasNewCommit || writtenBlobs > 0) {
        db.prepare("UPDATE repos SET updated_at = datetime('now') WHERE id = ?").run(repo.id);
    }

    const head = db
        .prepare(
            `SELECT commit_hash as hash
             FROM repo_commits
             WHERE repo_id = ?
             ORDER BY datetime(created_at) DESC, id DESC
             LIMIT 1`
        )
        .get(repo.id);

    return res.json({
        ok: true,
        repo: repo.name,
        writtenCommits,
        writtenBlobs,
        headHash: head?.hash || null
    });
});

router.get("/:name/pull", reposReadHeavyLimiter, (req, res) => {
    const queryError = validateRepoPullQuery(req.query);
    if (queryError) {
        return res.status(400).json({ error: queryError });
    }

    const name = repoNameFromParamsOr400(req, res);
    if (!name) {
        return;
    }
    const since = String(req.query.since || "").trim() || null;
    const includeBlobs = String(req.query.includeBlobs || "1") !== "0";

    const repo = getRepoByName(name);
    if (!repo) {
        return res.status(404).json({ error: "Repository not found" });
    }

    if (!canAccessRepo(repo.id, req.user.userId)) {
        return res.status(403).json({ error: "Access denied" });
    }

    const rows = db
        .prepare(
            `SELECT id, commit_hash as hash, parent_hash as parent, author, timestamp, message, files_json as filesJson, created_at as createdAt
             FROM repo_commits
             WHERE repo_id = ?
             ORDER BY datetime(created_at) ASC, id ASC`
        )
        .all(repo.id);

    let commits = rows.map((row) => ({
        hash: row.hash,
        parent: row.parent,
        author: row.author,
        timestamp: row.timestamp,
        message: row.message,
        files: JSON.parse(row.filesJson)
    }));

    if (since) {
        const idx = commits.findIndex((commit) => commit.hash === since);
        if (idx >= 0) {
            commits = commits.slice(idx + 1);
        }
    }

    const headCommit = rows.length ? rows[rows.length - 1] : null;
    const headFiles = headCommit ? JSON.parse(headCommit.filesJson) : {};

    let blobs = [];
    if (includeBlobs && headFiles && Object.keys(headFiles).length > 0) {
        const hashes = Array.from(new Set(Object.values(headFiles)));
        const placeholders = hashes.map(() => "?").join(",");
        blobs = db
            .prepare(
                `SELECT blob_hash as blobHash, content_base64 as contentBase64
                 FROM repo_blobs
                 WHERE repo_id = ?
                   AND blob_hash IN (${placeholders})`
            )
            .all(repo.id, ...hashes);
    }

    return res.json({
        repo: repo.name,
        commits,
        headHash: headCommit?.hash || null,
        headFiles,
        blobs
    });
});

router.get("/:name/snapshot", reposReadHeavyLimiter, (req, res) => {
    const queryError = validateRepoSnapshotQuery(req.query);
    if (queryError) {
        return res.status(400).json({ error: queryError });
    }

    const name = repoNameFromParamsOr400(req, res);
    if (!name) {
        return;
    }
    const commitHash = String(req.query.hash || "").trim() || null;

    const repo = getRepoByName(name);
    if (!repo) {
        return res.status(404).json({ error: "Repository not found" });
    }

    if (!canAccessRepo(repo.id, req.user.userId)) {
        return res.status(403).json({ error: "Access denied" });
    }

    let row;
    if (commitHash) {
        row = db
            .prepare(
                `SELECT commit_hash as hash, files_json as filesJson
                 FROM repo_commits
                 WHERE repo_id = ? AND commit_hash = ?`
            )
            .get(repo.id, commitHash);
    } else {
        row = db
            .prepare(
                `SELECT commit_hash as hash, files_json as filesJson
                 FROM repo_commits
                 WHERE repo_id = ?
                 ORDER BY datetime(created_at) DESC, id DESC
                 LIMIT 1`
            )
            .get(repo.id);
    }

    if (!row) {
        return res.json({ repo: repo.name, hash: null, files: {}, blobs: [] });
    }

    const files = JSON.parse(row.filesJson);
    const hashes = Array.from(new Set(Object.values(files)));
    let blobs = [];
    if (hashes.length) {
        const placeholders = hashes.map(() => "?").join(",");
        blobs = db
            .prepare(
                `SELECT blob_hash as blobHash, content_base64 as contentBase64
                 FROM repo_blobs
                 WHERE repo_id = ?
                   AND blob_hash IN (${placeholders})`
            )
            .all(repo.id, ...hashes);
    }

    return res.json({ repo: repo.name, hash: row.hash, files, blobs });
});

module.exports = { reposRouter: router };
