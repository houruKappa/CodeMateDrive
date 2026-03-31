const { verifyAccessToken } = require("./tokens");

function authMiddleware(req, res, next) {
    const authHeader = req.headers.authorization || "";
    const [scheme, token] = authHeader.split(" ");

    if (scheme !== "Bearer" || !token) {
        return res.status(401).json({ error: "Missing bearer token" });
    }

    try {
        const payload = verifyAccessToken(token);
        req.user = payload;
        return next();
    } catch (error) {
        return res.status(401).json({ error: "Invalid token" });
    }
}

module.exports = { authMiddleware };
