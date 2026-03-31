const buckets = new Map();

function cleanExpired(now, windowMs) {
    for (const [key, entry] of buckets.entries()) {
        if (now - entry.windowStart > windowMs) {
            buckets.delete(key);
        }
    }
}

function resolveDefaultKey(req) {
    return req.ip || req.socket?.remoteAddress || "unknown";
}

function createRateLimit({ windowMs, max, keyPrefix = "global", keyResolver }) {
    return (req, res, next) => {
        const now = Date.now();
        const resolvedKey =
            typeof keyResolver === "function"
                ? keyResolver(req)
                : resolveDefaultKey(req);
        const key = `${keyPrefix}:${String(resolvedKey || "unknown")}`;

        cleanExpired(now, windowMs);

        let entry = buckets.get(key);
        if (!entry || now - entry.windowStart > windowMs) {
            entry = { windowStart: now, count: 0 };
            buckets.set(key, entry);
        }

        entry.count += 1;

        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - entry.windowStart)) / 1000));
        res.setHeader("X-RateLimit-Limit", String(max));
        res.setHeader("X-RateLimit-Remaining", String(Math.max(0, max - entry.count)));
        res.setHeader("X-RateLimit-Reset", String(retryAfterSec));

        if (entry.count > max) {
            res.setHeader("Retry-After", String(retryAfterSec));
            return res.status(429).json({ error: "Too many requests" });
        }

        return next();
    };
}

module.exports = { createRateLimit };
