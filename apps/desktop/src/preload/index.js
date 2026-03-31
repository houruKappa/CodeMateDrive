const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("codemate", {
    version: "0.1.0",
    files: {
        list: (payload) => ipcRenderer.invoke("files:list", payload),
        create: (payload) => ipcRenderer.invoke("files:create", payload),
        get: (id) => ipcRenderer.invoke("files:get", id),
        rename: (payload) => ipcRenderer.invoke("files:rename", payload),
        move: (payload) => ipcRenderer.invoke("files:move", payload),
        favorite: (payload) => ipcRenderer.invoke("files:favorite", payload),
        trash: (id) => ipcRenderer.invoke("files:trash", id),
        restore: (id) => ipcRenderer.invoke("files:restore", id),
        remove: (id) => ipcRenderer.invoke("files:delete", id),
        emptyTrash: () => ipcRenderer.invoke("files:empty-trash"),
        resolveConflict: (payload) => ipcRenderer.invoke("files:resolve-conflict", payload),
        download: (payload) => ipcRenderer.invoke("files:download", payload)
    },
    sync: {
        list: () => ipcRenderer.invoke("sync:list"),
        setStatus: (payload) => ipcRenderer.invoke("sync:set-status", payload),
        preparePacket: (payload) => ipcRenderer.invoke("sync:prepare-packet", payload),
        applyPacket: (payload) => ipcRenderer.invoke("sync:apply-packet", payload)
    },
    signaling: {
        getState: () => ipcRenderer.invoke("signaling:get-state"),
        find: () => ipcRenderer.invoke("signaling:find"),
        offer: (payload) => ipcRenderer.invoke("signaling:offer", payload),
        answer: (payload) => ipcRenderer.invoke("signaling:answer", payload),
        ice: (payload) => ipcRenderer.invoke("signaling:ice", payload),
        onUpdate: (listener) => {
            const wrapped = (_event, payload) => listener(payload);
            ipcRenderer.on("signaling:update", wrapped);
            return () => ipcRenderer.removeListener("signaling:update", wrapped);
        },
        onMessage: (listener) => {
            const wrapped = (_event, payload) => listener(payload);
            ipcRenderer.on("signaling:message", wrapped);
            return () => ipcRenderer.removeListener("signaling:message", wrapped);
        }
    },
    auth: {
        session: () => ipcRenderer.invoke("auth:session"),
        register: (payload) => ipcRenderer.invoke("auth:register", payload),
        login: (payload) => ipcRenderer.invoke("auth:login", payload),
        logout: () => ipcRenderer.invoke("auth:logout"),
        setServerUrl: (payload) => ipcRenderer.invoke("auth:set-server-url", payload),
        pingServer: () => ipcRenderer.invoke("auth:ping-server"),
        devices: () => ipcRenderer.invoke("auth:devices"),
        revokeDevice: (payload) => ipcRenderer.invoke("auth:revoke-device", payload)
    },
    cloud: {
        syncFiles: () => ipcRenderer.invoke("cloud:sync-files"),
        pushFiles: () => ipcRenderer.invoke("cloud:push-files"),
        pullFiles: () => ipcRenderer.invoke("cloud:pull-files")
    }
});
