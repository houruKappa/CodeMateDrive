const http = require("http");
const express = require("express");
const cors = require("cors");
const { config } = require("./config");
const { authRouter } = require("./auth/routes");
const { reposRouter } = require("./repos/routes");
const { driveRouter } = require("./drive/routes");
const { createSignalingServer } = require("./signaling/ws");
const { createRateLimit } = require("./middleware/rateLimit");
const {
    writeLog,
    requestContext,
    requestLogger,
    notFoundHandler,
    errorHandler
} = require("./middleware/observability");

const app = express();

function normalizedCredentialIdentifier(req) {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (email) {
        return `email:${email}`;
    }
    const deviceId = typeof req.body?.deviceId === "string" ? req.body.deviceId.trim().toLowerCase() : "";
    if (deviceId) {
        return `device:${deviceId}`;
    }
    return "unknown-subject";
}

function normalizedSource(req) {
    return req.ip || req.socket?.remoteAddress || "unknown-source";
}

if (config.trustProxy) {
    app.set("trust proxy", true);
}

const globalLimiter = createRateLimit({
    windowMs: config.rateLimitWindowMs,
    max: config.rateLimitMax,
    keyPrefix: "global"
});

const authLimiter = createRateLimit({
    windowMs: config.authRateLimitWindowMs,
    max: config.authRateLimitMax,
    keyPrefix: "auth",
    keyResolver: (req) => `${normalizedCredentialIdentifier(req)}:${normalizedSource(req)}`
});

app.use(cors({ origin: config.corsOrigin }));
app.use(requestContext);
app.use(express.json({ limit: config.jsonBodyLimit }));
app.use(requestLogger);
app.use(globalLimiter);

app.get("/health", (req, res) => {
    res.json({ ok: true, service: "codemate-auth-signaling" });
});

app.use("/auth", authLimiter, authRouter);
app.use("/repos", reposRouter);
app.use("/drive", driveRouter);
app.use(notFoundHandler);
app.use(errorHandler({ isProd: config.isProd }));

const server = http.createServer(app);
createSignalingServer(server);

server.listen(config.port, () => {
    writeLog("info", "server_started", {
        port: config.port,
        url: `http://localhost:${config.port}`
    });
});
