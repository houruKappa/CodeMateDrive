const { randomUUID } = require("crypto");

function nowIso() {
    return new Date().toISOString();
}

function durationMsFrom(startNs) {
    const diffNs = process.hrtime.bigint() - startNs;
    return Number(diffNs / 1000000n);
}

function writeLog(level, event, payload = {}) {
    const entry = {
        ts: nowIso(),
        level,
        event,
        ...payload
    };

    const line = JSON.stringify(entry);
    if (level === "error") {
        console.error(line);
        return;
    }

    console.log(line);
}

function requestContext(req, res, next) {
    req.requestId = randomUUID();
    req.requestStartNs = process.hrtime.bigint();
    res.setHeader("x-request-id", req.requestId);
    next();
}

function requestLogger(req, res, next) {
    res.on("finish", () => {
        writeLog("info", "http_request", {
            requestId: req.requestId,
            method: req.method,
            path: req.originalUrl,
            status: res.statusCode,
            durationMs: durationMsFrom(req.requestStartNs),
            ip: req.ip || req.socket?.remoteAddress || "unknown",
            userAgent: req.get("user-agent") || "unknown"
        });
    });

    next();
}

function notFoundHandler(req, res) {
    res.status(404).json({
        error: "Not found",
        requestId: req.requestId
    });
}

function errorHandler({ isProd = false } = {}) {
    return (error, req, res, next) => {
        const statusCode = Number(error?.statusCode || error?.status || 500);
        const safeStatus = Number.isFinite(statusCode) && statusCode >= 400 ? statusCode : 500;
        const safeMessage = safeStatus >= 500 ? "Internal server error" : String(error?.message || "Request failed");

        writeLog("error", "http_error", {
            requestId: req.requestId,
            method: req.method,
            path: req.originalUrl,
            status: safeStatus,
            message: String(error?.message || "Unknown error"),
            stack: isProd ? undefined : error?.stack
        });

        if (res.headersSent) {
            next(error);
            return;
        }

        res.status(safeStatus).json({
            error: safeMessage,
            requestId: req.requestId
        });
    };
}

module.exports = {
    writeLog,
    requestContext,
    requestLogger,
    notFoundHandler,
    errorHandler
};