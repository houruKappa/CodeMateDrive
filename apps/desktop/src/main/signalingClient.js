const WebSocket = require("ws");

class SignalingClient {
    constructor(url) {
        this.url = url;
        this.ws = null;
        this.identity = null;
        this.syncState = "offline";
        this.onlineDevices = new Set();
        this.peerSessions = new Map();
        this.onUpdate = null;
        this.onSignal = null;
        this.reconnectTimer = null;
        this.manuallyClosed = false;
    }

    connect(identity) {
        this.identity = identity;
        this.manuallyClosed = false;

        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        if (this.ws) {
            try {
                this.manuallyClosed = true;
                this.ws.close();
            } catch (_error) {
                // ignore close race and reopen with next identity
            }
            this.ws = null;
            this.manuallyClosed = false;
        }

        this.#open();
    }

    requestFind() {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.identity) {
            return;
        }

        this.onlineDevices.clear();
        this.#emitUpdate();

        this.ws.send(
            JSON.stringify({
                type: "find",
                userId: this.identity.userId
            })
        );
    }

    getSnapshot() {
        return {
            syncState: this.syncState,
            onlineDevices: Array.from(this.onlineDevices),
            peerSessions: Array.from(this.peerSessions.values())
        };
    }

    sendOffer(targetDeviceId, sdp) {
        if (!this.#canSendToDevice(targetDeviceId) || !sdp) {
            return false;
        }

        const payload = {
            type: "offer",
            targetUserId: this.identity.userId,
            targetDeviceId,
            sdp
        };

        this.ws.send(JSON.stringify(payload));
        this.#setPeerState(targetDeviceId, "offer-sent", "offer");
        return true;
    }

    sendAnswer(targetDeviceId, sdp) {
        if (!this.#canSendToDevice(targetDeviceId) || !sdp) {
            return false;
        }

        this.ws.send(
            JSON.stringify({
                type: "answer",
                targetUserId: this.identity.userId,
                targetDeviceId,
                sdp
            })
        );

        this.#setPeerState(targetDeviceId, "answer-sent", "answer");
        return true;
    }

    sendIceCandidate(targetDeviceId, candidate) {
        if (!this.#canSendToDevice(targetDeviceId) || !candidate) {
            return false;
        }

        const payload = {
            type: "ice-candidate",
            targetUserId: this.identity.userId,
            targetDeviceId,
            candidate
        };

        this.ws.send(JSON.stringify(payload));
        this.#setPeerState(targetDeviceId, "candidate-sent", "ice-candidate");
        return true;
    }

    close() {
        this.manuallyClosed = true;
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        if (this.ws) {
            this.ws.close();
        }
    }

    #open() {
        if (!this.identity) {
            return;
        }

        this.syncState = "connecting";
        this.#emitUpdate();

        this.ws = new WebSocket(this.url);

        this.ws.on("open", () => {
            this.ws.send(
                JSON.stringify({
                    type: "register",
                    userId: this.identity.userId,
                    deviceId: this.identity.deviceId
                })
            );
        });

        this.ws.on("message", (raw) => {
            let message;
            try {
                message = JSON.parse(String(raw));
            } catch (_error) {
                return;
            }

            if (message.type === "registered") {
                this.syncState = "online";
                this.onlineDevices.clear();
                this.#emitUpdate();
                this.requestFind();
                return;
            }

            if (message.type === "device_online") {
                if (message.deviceId && message.deviceId !== this.identity.deviceId) {
                    this.onlineDevices.add(message.deviceId);
                    if (!this.peerSessions.has(message.deviceId)) {
                        this.#setPeerState(message.deviceId, "discovered", "device_online");
                    }
                    this.#emitUpdate();
                }
                return;
            }

            if (message.type === "find_complete") {
                this.syncState = "online";
                this.#emitUpdate();
                return;
            }

            if (message.type === "offer") {
                const fromDeviceId = message.fromDeviceId;
                if (!fromDeviceId) {
                    return;
                }

                this.#setPeerState(fromDeviceId, "offer-received", "offer");
                this.#emitSignal(message);
                return;
            }

            if (message.type === "answer") {
                const fromDeviceId = message.fromDeviceId;
                if (fromDeviceId) {
                    this.#setPeerState(fromDeviceId, "connected", "answer");
                }
                this.#emitSignal(message);
                return;
            }

            if (message.type === "ice-candidate") {
                const fromDeviceId = message.fromDeviceId;
                if (fromDeviceId) {
                    this.#setPeerState(fromDeviceId, "candidate-received", "ice-candidate");
                }
                this.#emitSignal(message);
            }
        });

        this.ws.on("error", () => {
            this.syncState = "offline";
            this.#emitUpdate();
        });

        this.ws.on("close", () => {
            this.syncState = "offline";
            this.onlineDevices.clear();
            this.peerSessions.clear();
            this.#emitUpdate();

            if (!this.manuallyClosed) {
                this.reconnectTimer = setTimeout(() => this.#open(), 3000);
            }
        });
    }

    #canSendToDevice(targetDeviceId) {
        return Boolean(
            this.ws &&
            this.ws.readyState === WebSocket.OPEN &&
            this.identity &&
            targetDeviceId &&
            targetDeviceId !== this.identity.deviceId
        );
    }

    #setPeerState(deviceId, state, lastEvent) {
        const current = this.peerSessions.get(deviceId) || {
            deviceId,
            state: "idle",
            lastEvent: "none",
            updatedAt: new Date().toISOString()
        };

        this.peerSessions.set(deviceId, {
            ...current,
            state,
            lastEvent,
            updatedAt: new Date().toISOString()
        });
        this.#emitUpdate();
    }

    #emitUpdate() {
        if (typeof this.onUpdate === "function") {
            this.onUpdate(this.getSnapshot());
        }
    }

    #emitSignal(message) {
        if (typeof this.onSignal === "function") {
            this.onSignal(message);
        }
    }
}

module.exports = { SignalingClient };
