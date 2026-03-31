const jwt = require("jsonwebtoken");
const { config } = require("../config");

function createAccessToken(payload) {
    return jwt.sign(payload, config.jwtAccessSecret, {
        expiresIn: config.jwtAccessTtl
    });
}

function createRefreshToken(payload) {
    return jwt.sign(payload, config.jwtRefreshSecret, {
        expiresIn: config.jwtRefreshTtl
    });
}

function verifyAccessToken(token) {
    return jwt.verify(token, config.jwtAccessSecret);
}

function verifyRefreshToken(token) {
    return jwt.verify(token, config.jwtRefreshSecret);
}

module.exports = {
    createAccessToken,
    createRefreshToken,
    verifyAccessToken,
    verifyRefreshToken
};
