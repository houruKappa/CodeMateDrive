const express = require("express");
const bcrypt = require("bcrypt");
const { randomUUID } = require("crypto");
const { db } = require("../db");
const {
    createAccessToken,
    createRefreshToken,
    verifyRefreshToken
} = require("./tokens");
const { authMiddleware } = require("./middleware");
const {
    validateAuthRegister,
    validateAuthLogin,
    validateRefresh,
    validateDeviceRevoke,
    validateKeyRotate
} = require("../middleware/validate");

const router = express.Router();

function tokensForUser(user) {
    const accessPayload = { userId: user.id, email: user.email };
    const refreshPayload = { ...accessPayload, sessionId: randomUUID() };
    return {
        accessToken: createAccessToken(accessPayload),
        refreshToken: createRefreshToken(refreshPayload)
    };
}

router.post("/register", async (req, res) => {
    const registerError = validateAuthRegister(req.body);
    if (registerError) {
        return res.status(400).json({ error: registerError });
    }

    const {
        email,
        password,
        publicKey,
        encryptedPrivateKey,
        deviceId = "desktop",
        deviceName = "Unknown device",
        devicePublicKey = null
    } = req.body || {};

    const normalizedEmail = String(email).trim().toLowerCase();
    const normalizedDeviceId = String(deviceId || "desktop").trim() || "desktop";
    const normalizedDeviceName = String(deviceName || "Unknown device").trim() || "Unknown device";

    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(normalizedEmail);
    if (existing) {
        return res.status(409).json({ error: "User already exists" });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const insertUser = db.prepare(
        `INSERT INTO users (email, password_hash, public_key, encrypted_private_key)
     VALUES (?, ?, ?, ?)`
    );

    const userResult = insertUser.run(
        normalizedEmail,
        passwordHash,
        publicKey,
        encryptedPrivateKey
    );

    db.prepare(
        `INSERT INTO devices (user_id, device_id, device_name, public_key)
     VALUES (?, ?, ?, ?)`
    ).run(userResult.lastInsertRowid, normalizedDeviceId, normalizedDeviceName, devicePublicKey);

    const user = {
        id: userResult.lastInsertRowid,
        email: normalizedEmail
    };

    const { accessToken, refreshToken } = tokensForUser(user);

    const refreshPayload = verifyRefreshToken(refreshToken);
    db.prepare(`INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES (?, ?, ?)`).run(
        user.id,
        refreshToken,
        new Date(refreshPayload.exp * 1000).toISOString()
    );

    return res.status(201).json({
        accessToken,
        refreshToken,
        user,
        keyVersion: 1,
        device: { deviceId: normalizedDeviceId, deviceName: normalizedDeviceName }
    });
});

router.post("/login", async (req, res) => {
    const loginError = validateAuthLogin(req.body);
    if (loginError) {
        return res.status(400).json({ error: loginError });
    }

    const { email, password, deviceId = "desktop", deviceName = "Unknown device", devicePublicKey = null } =
        req.body || {};
    const normalizedEmail = String(email).trim().toLowerCase();
    const normalizedDeviceId = String(deviceId || "desktop").trim() || "desktop";
    const normalizedDeviceName = String(deviceName || "Unknown device").trim() || "Unknown device";

    const user = db
        .prepare(
            `SELECT id, email, password_hash, encrypted_private_key, public_key
              , key_version
       FROM users WHERE email = ?`
        )
        .get(normalizedEmail);

    if (!user) {
        return res.status(401).json({ error: "Invalid credentials" });
    }

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
        return res.status(401).json({ error: "Invalid credentials" });
    }

    db.prepare(
        `INSERT INTO devices (user_id, device_id, device_name, public_key)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, device_id)
     DO UPDATE SET
         revoked = 0,
         device_name = excluded.device_name,
         public_key = COALESCE(excluded.public_key, devices.public_key)`
    ).run(user.id, normalizedDeviceId, normalizedDeviceName, devicePublicKey);

    const tokenUser = { id: user.id, email: user.email };
    const { accessToken, refreshToken } = tokensForUser(tokenUser);

    const refreshPayload = verifyRefreshToken(refreshToken);
    db.prepare(`INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES (?, ?, ?)`).run(
        user.id,
        refreshToken,
        new Date(refreshPayload.exp * 1000).toISOString()
    );

    return res.json({
        accessToken,
        refreshToken,
        user: tokenUser,
        encryptedPrivateKey: user.encrypted_private_key,
        publicKey: user.public_key,
        keyVersion: Number(user.key_version || 1)
    });
});

router.post("/refresh", (req, res) => {
    const refreshError = validateRefresh(req.body);
    if (refreshError) {
        return res.status(400).json({ error: refreshError });
    }

    const { refreshToken } = req.body || {};

    const tokenRow = db
        .prepare("SELECT user_id, expires_at FROM refresh_tokens WHERE token = ?")
        .get(refreshToken);

    if (!tokenRow) {
        return res.status(401).json({ error: "Invalid refresh token" });
    }

    if (new Date(tokenRow.expires_at).getTime() < Date.now()) {
        db.prepare("DELETE FROM refresh_tokens WHERE token = ?").run(refreshToken);
        return res.status(401).json({ error: "Expired refresh token" });
    }

    try {
        const payload = verifyRefreshToken(refreshToken);
        const user = db
            .prepare("SELECT id, email FROM users WHERE id = ?")
            .get(payload.userId);

        if (!user) {
            return res.status(401).json({ error: "User not found" });
        }

        const nextAccessToken = createAccessToken({ userId: user.id, email: user.email });
        return res.json({ accessToken: nextAccessToken });
    } catch (error) {
        return res.status(401).json({ error: "Invalid refresh token" });
    }
});

router.get("/devices", authMiddleware, (req, res) => {
    const rows = db
        .prepare(
            `SELECT device_id as deviceId, device_name as deviceName, public_key as publicKey, revoked, created_at as createdAt
       FROM devices WHERE user_id = ? ORDER BY created_at DESC`
        )
        .all(req.user.userId);

    return res.json({ devices: rows });
});

router.post("/devices/revoke", authMiddleware, (req, res) => {
    const revokeError = validateDeviceRevoke(req.body);
    if (revokeError) {
        return res.status(400).json({ error: revokeError });
    }

    const { deviceId } = req.body || {};
    const rotateKeys = req.body?.rotateKeys || null;

    const tx = db.transaction(() => {
        const result = db
            .prepare("UPDATE devices SET revoked = 1 WHERE user_id = ? AND device_id = ?")
            .run(req.user.userId, deviceId);

        if (result.changes === 0) {
            const error = new Error("Device not found");
            error.code = "DEVICE_NOT_FOUND";
            throw error;
        }

        let keyVersion = null;
        if (rotateKeys) {
            const current = db
                .prepare("SELECT key_version as keyVersion FROM users WHERE id = ?")
                .get(req.user.userId);

            if (!current) {
                const error = new Error("User not found");
                error.code = "USER_NOT_FOUND";
                throw error;
            }

            keyVersion = Number(current.keyVersion || 1) + 1;
            db.prepare(
                `UPDATE users
                 SET public_key = ?,
                     encrypted_private_key = ?,
                     key_version = ?,
                     keys_rotated_at = datetime('now')
                 WHERE id = ?`
            ).run(
                String(rotateKeys.publicKey || "").trim(),
                String(rotateKeys.encryptedPrivateKey || "").trim(),
                keyVersion,
                req.user.userId
            );

            db.prepare("DELETE FROM refresh_tokens WHERE user_id = ?").run(req.user.userId);
        }

        return { keyVersion };
    });

    try {
        const result = tx();
        return res.json({
            ok: true,
            deviceId,
            rotatedKeys: Boolean(rotateKeys),
            keyVersion: result.keyVersion,
            requiresFileKeyRewrap: Boolean(rotateKeys)
        });
    } catch (error) {
        if (error.code === "DEVICE_NOT_FOUND") {
            return res.status(404).json({ error: "Device not found" });
        }
        if (error.code === "USER_NOT_FOUND") {
            return res.status(404).json({ error: "User not found" });
        }
        return res.status(500).json({ error: "Failed to revoke device" });
    }
});

router.post("/keys/rotate", authMiddleware, (req, res) => {
    const rotateError = validateKeyRotate(req.body);
    if (rotateError) {
        return res.status(400).json({ error: rotateError });
    }

    const publicKey = String(req.body?.publicKey || "").trim();
    const encryptedPrivateKey = String(req.body?.encryptedPrivateKey || "").trim();

    const tx = db.transaction(() => {
        const row = db
            .prepare("SELECT key_version as keyVersion FROM users WHERE id = ?")
            .get(req.user.userId);

        if (!row) {
            throw new Error("User not found");
        }

        const nextVersion = Number(row.keyVersion || 1) + 1;
        db.prepare(
            `UPDATE users
             SET public_key = ?,
                 encrypted_private_key = ?,
                 key_version = ?,
                 keys_rotated_at = datetime('now')
             WHERE id = ?`
        ).run(publicKey, encryptedPrivateKey, nextVersion, req.user.userId);

        db.prepare("DELETE FROM refresh_tokens WHERE user_id = ?").run(req.user.userId);

        return nextVersion;
    });

    try {
        const keyVersion = tx();
        return res.json({
            ok: true,
            keyVersion,
            requiresFileKeyRewrap: true,
            note: "Rotate wrapped file keys for all accessible repositories"
        });
    } catch (error) {
        if (error.message === "User not found") {
            return res.status(404).json({ error: "User not found" });
        }
        return res.status(500).json({ error: "Failed to rotate keys" });
    }
});

module.exports = { authRouter: router };
