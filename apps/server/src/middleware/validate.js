function isObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asTrimmedString(value) {
    return typeof value === "string" ? value.trim() : "";
}

function isEmail(value) {
    return /.+@.+\..+/.test(asTrimmedString(value));
}

function validateAuthRegister(body) {
    if (!isObject(body)) {
        return "Invalid JSON body";
    }

    if (!isEmail(body.email)) {
        return "Invalid email format";
    }

    if (typeof body.password !== "string" || body.password.length < 8 || body.password.length > 128) {
        return "Password must be 8-128 chars";
    }

    if (asTrimmedString(body.publicKey).length < 32) {
        return "publicKey is required";
    }

    if (asTrimmedString(body.encryptedPrivateKey).length < 32) {
        return "encryptedPrivateKey is required";
    }

    if (body.deviceId !== undefined && asTrimmedString(body.deviceId).length > 128) {
        return "deviceId is too long";
    }

    if (body.deviceName !== undefined && asTrimmedString(body.deviceName).length > 128) {
        return "deviceName is too long";
    }

    return null;
}

function validateAuthLogin(body) {
    if (!isObject(body)) {
        return "Invalid JSON body";
    }

    if (!isEmail(body.email)) {
        return "Invalid email format";
    }

    if (typeof body.password !== "string" || body.password.length < 1 || body.password.length > 128) {
        return "Invalid password";
    }

    return null;
}

function validateRefresh(body) {
    if (!isObject(body)) {
        return "Invalid JSON body";
    }

    if (asTrimmedString(body.refreshToken).length < 16) {
        return "refreshToken is required";
    }

    return null;
}

function validateDeviceRevoke(body) {
    if (!isObject(body)) {
        return "Invalid JSON body";
    }

    if (asTrimmedString(body.deviceId).length < 1) {
        return "deviceId is required";
    }

    if (body.rotateKeys !== undefined) {
        if (!isObject(body.rotateKeys)) {
            return "rotateKeys must be an object";
        }

        if (asTrimmedString(body.rotateKeys.publicKey).length < 32) {
            return "rotateKeys.publicKey is required";
        }

        if (asTrimmedString(body.rotateKeys.encryptedPrivateKey).length < 32) {
            return "rotateKeys.encryptedPrivateKey is required";
        }
    }

    return null;
}

function validateKeyRotate(body) {
    if (!isObject(body)) {
        return "Invalid JSON body";
    }

    if (asTrimmedString(body.publicKey).length < 32) {
        return "publicKey is required";
    }

    if (asTrimmedString(body.encryptedPrivateKey).length < 32) {
        return "encryptedPrivateKey is required";
    }

    return null;
}

function validateRepoCreate(body) {
    if (!isObject(body)) return "Invalid JSON body";
    const name = asTrimmedString(body.name).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-_]{1,63}$/.test(name)) {
        return "Invalid repo name. Use [a-z0-9-_], 2-64 chars.";
    }
    return null;
}

function validateRepoShare(body) {
    if (!isObject(body)) return "Invalid JSON body";
    const name = asTrimmedString(body.name).toLowerCase();
    const email = asTrimmedString(body.email).toLowerCase();
    if (!name) return "name is required";
    if (!isEmail(email)) return "email is invalid";
    return null;
}

function validateRepoKeyBulk(body) {
    if (!isObject(body)) return "Invalid JSON body";
    if (!Array.isArray(body.items) || body.items.length === 0) {
        return "items must be a non-empty array";
    }

    if (body.items.length > 2000) {
        return "items array too large";
    }

    for (const item of body.items) {
        if (!isObject(item)) return "Each item must be an object";
        if (!asTrimmedString(item.fileId)) return "Each item must include fileId";
        if (!isEmail(item.recipientEmail)) return "Each item must include valid recipientEmail";
        if (!asTrimmedString(item.wrappedFileKey)) return "Each item must include wrappedFileKey";
    }

    return null;
}

function validateRepoPush(body) {
    if (!isObject(body)) return "Invalid JSON body";
    if (!Array.isArray(body.commits) || body.commits.length === 0) {
        return "commits must be a non-empty array";
    }
    if (body.commits.length > 500) {
        return "Too many commits in one push";
    }
    if (body.blobs !== undefined && !Array.isArray(body.blobs)) {
        return "blobs must be an array";
    }
    if (Array.isArray(body.blobs) && body.blobs.length > 5000) {
        return "Too many blobs in one push";
    }
    return null;
}

function validateRepoPullQuery(query) {
    if (!isObject(query)) return "Invalid query";

    const since = asTrimmedString(query.since);
    if (since && since.length > 128) {
        return "since is too long";
    }

    const includeBlobsRaw = query.includeBlobs;
    if (includeBlobsRaw !== undefined) {
        const value = asTrimmedString(includeBlobsRaw).toLowerCase();
        const allowed = new Set(["0", "1", "true", "false"]);
        if (!allowed.has(value)) {
            return "includeBlobs must be one of 0, 1, true, false";
        }
    }

    return null;
}

function validateRepoSnapshotQuery(query) {
    if (!isObject(query)) return "Invalid query";

    const hash = asTrimmedString(query.hash);
    if (hash && hash.length > 128) {
        return "hash is too long";
    }

    return null;
}

module.exports = {
    validateAuthRegister,
    validateAuthLogin,
    validateRefresh,
    validateDeviceRevoke,
    validateKeyRotate,
    validateRepoCreate,
    validateRepoShare,
    validateRepoKeyBulk,
    validateRepoPush,
    validateRepoPullQuery,
    validateRepoSnapshotQuery
};
