const {
    generateRsaKeyPair,
    encryptPrivateKeyWithPassword,
    decryptPrivateKeyWithPassword,
    wrapFileKeyForPublicKey,
    unwrapFileKeyForPrivateKey
} = require("./keys");

const {
    generateFileKey,
    encryptBytesAesGcm,
    decryptBytesAesGcm
} = require("./fileCrypto");

module.exports = {
    generateRsaKeyPair,
    encryptPrivateKeyWithPassword,
    decryptPrivateKeyWithPassword,
    wrapFileKeyForPublicKey,
    unwrapFileKeyForPrivateKey,
    generateFileKey,
    encryptBytesAesGcm,
    decryptBytesAesGcm
};
