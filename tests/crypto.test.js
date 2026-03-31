const assert = require("node:assert/strict");
const test = require("node:test");
const cryptoApi = require("../packages/crypto/src");

test("RSA private key encrypt/decrypt roundtrip", () => {
    const { publicKeyPem, privateKeyPem } = cryptoApi.generateRsaKeyPair();
    const encrypted = cryptoApi.encryptPrivateKeyWithPassword(privateKeyPem, "StrongPass123!");
    const decrypted = cryptoApi.decryptPrivateKeyWithPassword(encrypted, "StrongPass123!");

    assert.ok(publicKeyPem.includes("BEGIN PUBLIC KEY"));
    assert.equal(decrypted, privateKeyPem);
});

test("AES-GCM file payload roundtrip", () => {
    const key = cryptoApi.generateFileKey();
    const plain = Buffer.from("codemate-sync-payload", "utf8");
    const encrypted = cryptoApi.encryptBytesAesGcm(plain, key);
    const decrypted = cryptoApi.decryptBytesAesGcm(encrypted, key);

    assert.equal(decrypted.toString("utf8"), "codemate-sync-payload");
});

test("File key wrap/unwrap roundtrip", () => {
    const { publicKeyPem, privateKeyPem } = cryptoApi.generateRsaKeyPair();
    const fileKey = cryptoApi.generateFileKey();

    const wrapped = cryptoApi.wrapFileKeyForPublicKey(fileKey, publicKeyPem);
    const unwrapped = cryptoApi.unwrapFileKeyForPrivateKey(wrapped, privateKeyPem);

    assert.equal(Buffer.compare(fileKey, unwrapped), 0);
});
