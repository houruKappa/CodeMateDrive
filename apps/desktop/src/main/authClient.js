const fs = require("fs");
const path = require("path");
const os = require("os");
const { app } = require("electron");
const { generateRsaKeyPair, encryptPrivateKeyWithPassword } = require("@codemate/crypto");

class AuthClient {
    constructor({ serverUrl, fallbackServerUrl = null, preserveProvidedServerUrl = false }) {
        this.serverUrl = normalizeServerUrl(serverUrl || "https://server.codematedrive.website");
        this.fallbackServerUrl = fallbackServerUrl ? normalizeServerUrl(fallbackServerUrl) : null;
        this.preserveProvidedServerUrl = Boolean(preserveProvidedServerUrl);
        this.session = null;
        this.onSessionChanged = null;
        this.sessionPath = path.join(app.getPath("userData"), "auth-session.json");
        this.#loadPersistedSession();
    }

    getSession() {
        if (!this.session) {
            return {
                authenticated: false,
                serverUrl: this.serverUrl,
                user: null,
                keyVersion: null,
                deviceId: this.defaultDeviceId(),
                deviceName: this.defaultDeviceName()
            };
        }

        return {
            authenticated: true,
            serverUrl: this.serverUrl,
            user: this.session.user,
            keyVersion: this.session.keyVersion || null,
            deviceId: this.session.deviceId,
            deviceName: this.session.deviceName
        };
    }

    defaultDeviceId() {
        const host = String(os.hostname() || "desktop").toLowerCase().replace(/[^a-z0-9-]/g, "-");
        return `desktop-${host}`;
    }

    defaultDeviceName() {
        return `${os.hostname()} Desktop`;
    }

    async register({ email, password, deviceName }) {
        const normalizedDeviceName = String(deviceName || this.defaultDeviceName()).trim() || this.defaultDeviceName();
        const deviceId = this.defaultDeviceId();

        const { publicKeyPem, privateKeyPem } = generateRsaKeyPair();
        const encryptedPrivateKey = encryptPrivateKeyWithPassword(privateKeyPem, String(password));

        const result = await this.#request("/auth/register", {
            method: "POST",
            body: {
                email,
                password,
                publicKey: publicKeyPem,
                encryptedPrivateKey: JSON.stringify(encryptedPrivateKey),
                deviceId,
                deviceName: normalizedDeviceName,
                devicePublicKey: publicKeyPem
            }
        });

        this.session = {
            accessToken: result.accessToken,
            refreshToken: result.refreshToken,
            user: result.user,
            keyVersion: result.keyVersion || null,
            deviceId,
            deviceName: normalizedDeviceName
        };

        this.#persistSession();
        this.#emitSessionChanged();

        return this.getSession();
    }

    async login({ email, password, deviceName }) {
        const normalizedDeviceName = String(deviceName || this.defaultDeviceName()).trim() || this.defaultDeviceName();
        const deviceId = this.defaultDeviceId();

        const result = await this.#request("/auth/login", {
            method: "POST",
            body: {
                email,
                password,
                deviceId,
                deviceName: normalizedDeviceName
            }
        });

        this.session = {
            accessToken: result.accessToken,
            refreshToken: result.refreshToken,
            user: result.user,
            keyVersion: result.keyVersion || null,
            deviceId,
            deviceName: normalizedDeviceName
        };

        this.#persistSession();
        this.#emitSessionChanged();

        return this.getSession();
    }

    logout() {
        this.#invalidateSession();
        return this.getSession();
    }

    async listDevices() {
        this.#ensureAuth();
        const result = await this.#request("/auth/devices", {
            method: "GET",
            token: this.session.accessToken,
            allowRefresh: true
        });

        return result.devices || [];
    }

    async revokeDevice(deviceId) {
        this.#ensureAuth();
        const result = await this.#request("/auth/devices/revoke", {
            method: "POST",
            token: this.session.accessToken,
            allowRefresh: true,
            body: { deviceId }
        });

        return result;
    }

    async getDriveSnapshot() {
        this.#ensureAuth();
        return this.#request("/drive/snapshot", {
            method: "GET",
            token: this.session.accessToken,
            allowRefresh: true
        });
    }

    async saveDriveSnapshot(items, source = "desktop") {
        this.#ensureAuth();
        return this.#request("/drive/snapshot", {
            method: "POST",
            token: this.session.accessToken,
            allowRefresh: true,
            body: {
                source,
                items: Array.isArray(items) ? items : []
            }
        });
    }

    async syncDriveSnapshot(items, source = "desktop") {
        this.#ensureAuth();
        return this.#request("/drive/sync", {
            method: "POST",
            token: this.session.accessToken,
            allowRefresh: true,
            body: {
                source,
                deviceId: this.session?.deviceId || this.defaultDeviceId(),
                items: Array.isArray(items) ? items : []
            }
        });
    }

    setServerUrl(serverUrl) {
        const normalized = normalizeServerUrl(serverUrl);
        this.serverUrl = normalized;
        this.#persistSession();
        this.#emitSessionChanged();

        return this.getSession();
    }

    async pingServer() {
        const checkedAt = new Date().toISOString();
        try {
            await this.#request("/health", {
                method: "GET",
                allowRefresh: false
            });

            return {
                ok: true,
                serverUrl: this.serverUrl,
                checkedAt
            };
        } catch (error) {
            return {
                ok: false,
                serverUrl: this.serverUrl,
                checkedAt,
                error: String(error?.message || "Server is unreachable")
            };
        }
    }

    #ensureAuth() {
        if (!this.session?.accessToken) {
            throw new Error("Требуется вход в аккаунт");
        }
    }

    async #refresh() {
        if (!this.session?.refreshToken) {
            throw new Error("Сессия истекла. Войдите снова");
        }

        const refreshed = await this.#request("/auth/refresh", {
            method: "POST",
            body: { refreshToken: this.session.refreshToken },
            allowRefresh: false
        });

        this.session.accessToken = refreshed.accessToken;
        this.#persistSession();
        this.#emitSessionChanged();
    }

    #invalidateSession(message = null) {
        this.session = null;
        this.#persistSession();
        this.#emitSessionChanged();

        if (message) {
            const error = new Error(String(message));
            error.status = 401;
            throw error;
        }
    }

    #emitSessionChanged() {
        if (typeof this.onSessionChanged === "function") {
            this.onSessionChanged(this.getSession());
        }
    }

    #loadPersistedSession() {
        try {
            if (!fs.existsSync(this.sessionPath)) {
                return;
            }

            const raw = fs.readFileSync(this.sessionPath, "utf8").trim();
            if (!raw) {
                return;
            }

            const payload = JSON.parse(raw);
            if (!payload || typeof payload !== "object") {
                return;
            }

            if (payload.serverUrl && !this.preserveProvidedServerUrl) {
                this.serverUrl = normalizeServerUrl(payload.serverUrl);
            }

            if (!payload.accessToken || !payload.refreshToken || !payload.user || !payload.deviceId) {
                return;
            }

            this.session = {
                accessToken: payload.accessToken,
                refreshToken: payload.refreshToken,
                user: payload.user,
                keyVersion: payload.keyVersion || null,
                deviceId: payload.deviceId,
                deviceName: payload.deviceName || this.defaultDeviceName()
            };
        } catch (_error) {
            this.session = null;
        }
    }

    #persistSession() {
        try {
            const payload = {
                serverUrl: this.serverUrl
            };

            if (this.session) {
                Object.assign(payload, this.session);
            }

            fs.writeFileSync(this.sessionPath, JSON.stringify(payload, null, 2), "utf8");
        } catch (_error) {
            // best-effort persistence; runtime auth should continue even if write fails
        }
    }

    #clearPersistedSession() {
        try {
            if (fs.existsSync(this.sessionPath)) {
                fs.unlinkSync(this.sessionPath);
            }
        } catch (_error) {
            // ignore cleanup errors
        }
    }

    async #request(pathname, { method = "GET", token = null, body = null, allowRefresh = false } = {}) {
        const headers = { "content-type": "application/json" };
        if (token) {
            headers.authorization = `Bearer ${token}`;
        }

        const send = async (baseUrl) => {
            const response = await fetch(`${baseUrl}${pathname}`, {
                method,
                headers,
                body: body ? JSON.stringify(body) : undefined
            });

            const payload = await response.json().catch(() => ({}));
            if (!response.ok) {
                const error = new Error(payload.error || `Request failed: ${response.status}`);
                error.status = response.status;
                throw error;
            }

            return payload;
        };

        const sendWithFallback = async () => {
            try {
                return await send(this.serverUrl);
            } catch (primaryError) {
                if (primaryError?.status) {
                    throw primaryError;
                }

                const alternates = [
                    alternateLoopbackServerUrl(this.serverUrl),
                    alternateProtocolServerUrl(this.serverUrl),
                    preferredRemoteFallback(this.serverUrl, this.fallbackServerUrl)
                ].filter(Boolean);

                for (const alternateUrl of alternates) {
                    try {
                        const payload = await send(alternateUrl);
                        this.serverUrl = alternateUrl;
                        this.#persistSession();
                        this.#emitSessionChanged();
                        return payload;
                    } catch (_secondaryError) {
                        // Try the next fallback candidate.
                    }
                }

                throw primaryError;
            }
        };

        try {
            return await sendWithFallback();
        } catch (error) {
            if (error?.status === 401 && this.session) {
                this.#invalidateSession("Сессия истекла. Войдите снова");
            }

            if (!allowRefresh || error.status !== 401) {
                if (!error?.status) {
                    const message = this.#connectionHelpMessage(error);
                    const wrapped = new Error(message);
                    wrapped.cause = error;
                    throw wrapped;
                }
                throw error;
            }

            try {
                await this.#refresh();
            } catch (_refreshError) {
                this.#invalidateSession("Сессия истекла. Войдите снова");
            }
            headers.authorization = `Bearer ${this.session.accessToken}`;
            try {
                return await sendWithFallback();
            } catch (retryError) {
                if (retryError?.status === 401) {
                    this.#invalidateSession("Сессия истекла. Войдите снова");
                }
                throw retryError;
            }
        }
    }

    #connectionHelpMessage(error) {
        const code = error?.cause?.code || error?.code || "NETWORK_ERROR";
        return `Не удалось подключиться к серверу авторизации (${this.serverUrl}, ${code}). Запустите сервер (npm run dev:server) или укажите рабочий URL сервера в форме входа.`;
    }
}

function normalizeServerUrl(value) {
    const raw = String(value || "").trim();
    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
    try {
        const parsed = new URL(withProtocol);
        if (!["http:", "https:"].includes(parsed.protocol)) {
            throw new Error("INVALID_PROTOCOL");
        }
        parsed.pathname = "";
        parsed.search = "";
        parsed.hash = "";
        return String(parsed).replace(/\/$/, "");
    } catch (_error) {
        throw new Error("Некорректный URL сервера. Используйте формат http://host:port");
    }
}

function alternateLoopbackServerUrl(baseUrl) {
    try {
        const parsed = new URL(baseUrl);
        if (parsed.hostname === "localhost") {
            parsed.hostname = "127.0.0.1";
            return String(parsed).replace(/\/$/, "");
        }
        if (parsed.hostname === "127.0.0.1") {
            parsed.hostname = "localhost";
            return String(parsed).replace(/\/$/, "");
        }
        return null;
    } catch (_error) {
        return null;
    }
}

function alternateProtocolServerUrl(baseUrl) {
    try {
        const parsed = new URL(baseUrl);
        if (parsed.protocol === "https:") {
            parsed.protocol = "http:";
            return String(parsed).replace(/\/$/, "");
        }
        if (parsed.protocol === "http:") {
            parsed.protocol = "https:";
            return String(parsed).replace(/\/$/, "");
        }
        return null;
    } catch (_error) {
        return null;
    }
}

function preferredRemoteFallback(currentUrl, fallbackUrl) {
    if (!fallbackUrl) {
        return null;
    }

    try {
        const current = new URL(currentUrl);
        const fallback = new URL(fallbackUrl);
        const isLoopback = current.hostname === "localhost" || current.hostname === "127.0.0.1";
        if (!isLoopback) {
            return null;
        }

        if (current.origin === fallback.origin) {
            return null;
        }

        return String(fallback).replace(/\/$/, "");
    } catch (_error) {
        return null;
    }
}

module.exports = { AuthClient };
