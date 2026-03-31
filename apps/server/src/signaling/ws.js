const { WebSocketServer } = require("ws");

function createSignalingServer(server) {
  const wss = new WebSocketServer({ server, path: "/ws" });
  const clients = new Map();

  function keyOf(userId, deviceId) {
    return `${userId}:${deviceId}`;
  }

  function send(ws, message) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  function sendByIdentity(userId, deviceId, message) {
    const ws = clients.get(keyOf(userId, deviceId));
    if (ws) {
      send(ws, message);
    }
    return Boolean(ws);
  }

  function relayToTarget(ws, type, payload) {
    const { targetUserId, targetDeviceId } = payload;

    if (!targetUserId || !targetDeviceId) {
      send(ws, {
        type: "error",
        error: `${type} requires targetUserId and targetDeviceId`
      });
      return false;
    }

    const delivered = sendByIdentity(String(targetUserId), String(targetDeviceId), {
      ...payload,
      type,
      fromUserId: ws.identity.userId,
      fromDeviceId: ws.identity.deviceId
    });

    if (!delivered) {
      send(ws, {
        type: "error",
        error: `Target device is offline: ${targetUserId}:${targetDeviceId}`
      });
      return false;
    }

    return true;
  }

  function onlineDevicesForUser(userId) {
    const result = [];
    for (const [key] of clients) {
      const [uid, did] = key.split(":");
      if (uid === String(userId)) {
        result.push(did);
      }
    }
    return result;
  }

  wss.on("connection", (ws) => {
    ws.identity = null;

    ws.on("message", (data) => {
      let message;
      try {
        message = JSON.parse(String(data));
      } catch (error) {
        send(ws, { type: "error", error: "Invalid JSON" });
        return;
      }

      if (message.type === "register") {
        const { userId, deviceId } = message;
        if (!userId || !deviceId) {
          send(ws, { type: "error", error: "register requires userId and deviceId" });
          return;
        }

        ws.identity = { userId: String(userId), deviceId: String(deviceId) };
        clients.set(keyOf(ws.identity.userId, ws.identity.deviceId), ws);

        send(ws, { type: "registered", userId: ws.identity.userId, deviceId: ws.identity.deviceId });
        return;
      }

      if (!ws.identity) {
        send(ws, { type: "error", error: "Device is not registered" });
        return;
      }

      if (message.type === "find") {
        const targetUserId = String(message.userId || ws.identity.userId);
        const devices = onlineDevicesForUser(targetUserId);
        for (const deviceId of devices) {
          if (deviceId !== ws.identity.deviceId || targetUserId !== ws.identity.userId) {
            send(ws, { type: "device_online", userId: targetUserId, deviceId });
          }
        }
        send(ws, { type: "find_complete", userId: targetUserId, count: devices.length });
        return;
      }

      if (message.type === "ice-candidate") {
        const { targetUserId, targetDeviceId, candidate } = message;
        if (!targetUserId || !targetDeviceId || !candidate) {
          send(ws, { type: "error", error: "ice-candidate requires targetUserId, targetDeviceId, candidate" });
          return;
        }

        relayToTarget(ws, "ice-candidate", { targetUserId, targetDeviceId, candidate });
        return;
      }

      if (message.type === "offer") {
        const { targetUserId, targetDeviceId, sdp } = message;
        if (!sdp) {
          send(ws, { type: "error", error: "offer requires sdp" });
          return;
        }

        relayToTarget(ws, "offer", { targetUserId, targetDeviceId, sdp });
        return;
      }

      if (message.type === "answer") {
        const { targetUserId, targetDeviceId, sdp } = message;
        if (!sdp) {
          send(ws, { type: "error", error: "answer requires sdp" });
          return;
        }

        relayToTarget(ws, "answer", { targetUserId, targetDeviceId, sdp });
        return;
      }

      send(ws, { type: "error", error: `Unsupported message type: ${message.type}` });
    });

    ws.on("close", () => {
      if (ws.identity) {
        clients.delete(keyOf(ws.identity.userId, ws.identity.deviceId));
      }
    });
  });

  return wss;
}

module.exports = { createSignalingServer };
