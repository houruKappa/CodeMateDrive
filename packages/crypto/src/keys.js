const { generateKeyPairSync, randomBytes, pbkdf2Sync, createCipheriv, createDecipheriv, privateDecrypt, publicEncrypt, constants } = require("crypto");

function generateRsaKeyPair() {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
        modulusLength: 4096,
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" }
    });

    return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

function deriveKeyFromPassword(password, salt) {
    return pbkdf2Sync(password, salt, 310000, 32, "sha256");
}

function encryptPrivateKeyWithPassword(privateKeyPem, password) {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = deriveKeyFromPassword(password, salt);

    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(privateKeyPem, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
        algorithm: "aes-256-gcm",
        kdf: "pbkdf2-sha256",
        iterations: 310000,
        salt: salt.toString("base64"),
        iv: iv.toString("base64"),
        tag: tag.toString("base64"),
        ciphertext: encrypted.toString("base64")
    };
}

function decryptPrivateKeyWithPassword(payload, password) {
    const salt = Buffer.from(payload.salt, "base64");
    const iv = Buffer.from(payload.iv, "base64");
    const tag = Buffer.from(payload.tag, "base64");
    const ciphertext = Buffer.from(payload.ciphertext, "base64");

    const key = deriveKeyFromPassword(password, salt);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);

    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString("utf8");
}

function wrapFileKeyForPublicKey(fileKey, publicKeyPem) {
    const wrapped = publicEncrypt(
        {
            key: publicKeyPem,
            padding: constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: "sha256"
        },
        fileKey
    );

    return wrapped.toString("base64");
}

function unwrapFileKeyForPrivateKey(wrappedBase64, privateKeyPem) {
    return privateDecrypt(
        {
            key: privateKeyPem,
            padding: constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: "sha256"
        },
        Buffer.from(wrappedBase64, "base64")
    );
}

module.exports = {
    generateRsaKeyPair,
    encryptPrivateKeyWithPassword,
    decryptPrivateKeyWithPassword,
    wrapFileKeyForPublicKey,
    unwrapFileKeyForPrivateKey
};
