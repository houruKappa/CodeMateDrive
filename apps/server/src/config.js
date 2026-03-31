const path = require("path");
const dotenv = require("dotenv");

dotenv.config();

const isProd = process.env.NODE_ENV === "production";

const config = {
    port: Number(process.env.PORT || 4000),
    corsOrigin: process.env.CORS_ORIGIN || "https://codematedrive.website",
    trustProxy: process.env.TRUST_PROXY === "1",
    jwtAccessSecret: process.env.JWT_ACCESS_SECRET || "dev_access_secret",
    jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || "dev_refresh_secret",
    jwtAccessTtl: process.env.JWT_ACCESS_TTL || "15m",
    jwtRefreshTtl: process.env.JWT_REFRESH_TTL || "30d",
    rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000),
    rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 300),
    authRateLimitWindowMs: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS || 60_000),
    authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX || 30),
    jsonBodyLimit: process.env.JSON_BODY_LIMIT || "50mb",
    dbPath: process.env.DB_PATH
        ? path.resolve(process.cwd(), process.env.DB_PATH)
        : path.resolve(process.cwd(), "codemate.db"),
    isProd
};

module.exports = { config };
