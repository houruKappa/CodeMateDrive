import React from "react";
import { mobileDb, seedMobileDb } from "./db/mobileDb";

const TABS = [
    { key: "home", label: "Главная" },
    { key: "files", label: "Файлы" },
    { key: "profile", label: "Профиль" }
];

const AUTH_STORAGE_KEY = "codemate-mobile-auth";
const DEFAULT_SERVER_URL = resolveDefaultServerUrl();

export default function App() {
    const [tab, setTab] = React.useState("home");
    const [files, setFiles] = React.useState([]);
    const [queue, setQueue] = React.useState([]);
    const [selectedFileId, setSelectedFileId] = React.useState(null);
    const [currentFolderId, setCurrentFolderId] = React.useState(null);
    const [search, setSearch] = React.useState("");
    const [searchDraft, setSearchDraft] = React.useState("");
    const [expandedFolderIds, setExpandedFolderIds] = React.useState(() => new Set(["root"]));
    const [itemDialog, setItemDialog] = React.useState({
        open: false,
        mode: "create-folder",
        name: "",
        targetId: null,
        title: ""
    });
    const [moveDialog, setMoveDialog] = React.useState({
        open: false,
        itemId: null,
        targetFolderId: "root",
        options: []
    });
    const [notice, setNotice] = React.useState({
        id: 0,
        message: "",
        tone: "info"
    });
    const [unlockRequired, setUnlockRequired] = React.useState(false);
    const [compat, setCompat] = React.useState({
        shareTarget: false,
        shareFiles: false,
        webAuthn: false,
        cameraCapture: false,
        serviceWorker: false
    });
    const [authSession, setAuthSession] = React.useState(() => loadStoredAuthSession());
    const [authForm, setAuthForm] = React.useState({
        email: "",
        password: "",
        deviceName: "",
        serverUrl: loadStoredAuthSession()?.serverUrl || DEFAULT_SERVER_URL
    });
    const [authBusy, setAuthBusy] = React.useState(false);
    const [authDevices, setAuthDevices] = React.useState([]);

    const importInputRef = React.useRef(null);
    const cameraInputRef = React.useRef(null);

    const pushNotice = React.useCallback((message, tone = "info") => {
        const normalized = String(message || "").trim();
        if (!normalized) {
            return;
        }

        setNotice({
            id: Date.now(),
            message: normalized,
            tone
        });
    }, []);

    React.useEffect(() => {
        if (!notice.message) {
            return;
        }

        const timer = setTimeout(() => {
            setNotice((prev) => ({ ...prev, message: "" }));
        }, 3200);

        return () => clearTimeout(timer);
    }, [notice.id, notice.message]);

    const refresh = React.useCallback(async () => {
        await seedMobileDb();
        const [nextFiles, nextQueue] = await Promise.all([
            mobileDb.files.orderBy("updatedAt").reverse().toArray(),
            mobileDb.syncQueue.orderBy("createdAt").reverse().toArray()
        ]);

        setFiles(nextFiles);
        setQueue(nextQueue);

        if (nextFiles.length > 0 && !nextFiles.some((item) => item.id === selectedFileId)) {
            const firstRealFile = nextFiles.find((item) => item.type === "file") || nextFiles[0];
            setSelectedFileId(firstRealFile.id);
        }
    }, [authSession]);

    React.useEffect(() => {
        refresh();
    }, [refresh]);

    React.useEffect(() => {
        if (currentFolderId == null) {
            return;
        }

        const exists = files.some((item) => item.id === currentFolderId && item.type === "folder");
        if (!exists) {
            setCurrentFolderId(null);
        }
    }, [files, currentFolderId]);

    React.useEffect(() => {
        const timer = setTimeout(() => {
            setSearch(searchDraft);
        }, 180);

        return () => clearTimeout(timer);
    }, [searchDraft]);

    React.useEffect(() => {
        persistAuthSession(authSession);
    }, [authSession]);

    React.useEffect(() => {
        const biometricEnabled = window.localStorage.getItem("codemate-biometric-enabled") === "1";
        if (biometricEnabled) {
            setUnlockRequired(true);
        }
    }, []);

    React.useEffect(() => {
        setCompat({
            shareTarget: Boolean(window.launchQueue && typeof window.launchQueue.setConsumer === "function"),
            shareFiles: Boolean(navigator.share && navigator.canShare),
            webAuthn: Boolean(window.PublicKeyCredential && navigator.credentials),
            cameraCapture: Boolean(navigator.mediaDevices?.getUserMedia),
            serviceWorker: "serviceWorker" in navigator
        });
    }, []);

    const favorites = files.filter((item) => item.isFavorite);
    const selectedFile = files.find((item) => item.id === selectedFileId) || null;
    const folders = files.filter((item) => item.type === "folder");
    const isGlobalSearchMode = String(search || "").trim().length > 0;
    const visibleItems = files
        .filter((item) => {
            if (isGlobalSearchMode) {
                return matchesSearch(item.name, search);
            }
            return (item.parentId ?? null) === (currentFolderId ?? null);
        })
        .sort((a, b) => {
            if (a.type !== b.type) {
                return a.type === "folder" ? -1 : 1;
            }
            return String(a.name || "").localeCompare(String(b.name || ""));
        });

    const hasAnyImportPath = true;

    const fileMap = React.useMemo(() => {
        const map = new Map();
        for (const file of files) {
            map.set(file.id, file);
        }
        return map;
    }, [files]);

    const folderPath = React.useMemo(() => {
        const rootName = authSession?.deviceName || "Mobile device";
        const result = [{ id: "root", name: rootName }];
        if (currentFolderId == null) {
            return result;
        }

        const chain = [];
        let cursor = fileMap.get(currentFolderId);
        const visited = new Set();
        while (cursor && !visited.has(cursor.id)) {
            visited.add(cursor.id);
            chain.push({ id: cursor.id, name: cursor.name || "Folder" });
            cursor = fileMap.get(cursor.parentId ?? null);
        }

        chain.reverse();
        return result.concat(chain);
    }, [authSession?.deviceName, currentFolderId, fileMap]);

    const destinationFolders = React.useMemo(() => {
        const rootName = authSession?.deviceName || "Mobile device";
        const result = [{ id: "root", label: `${rootName} /` }];
        for (const folder of folders) {
            const parts = [folder.name || `folder-${folder.id}`];
            let cursor = fileMap.get(folder.parentId ?? null);
            const visited = new Set([folder.id]);
            while (cursor && !visited.has(cursor.id)) {
                visited.add(cursor.id);
                parts.unshift(cursor.name || `folder-${cursor.id}`);
                cursor = fileMap.get(cursor.parentId ?? null);
            }
            result.push({
                id: folder.id,
                label: `${rootName} / ${parts.join(" / ")}`
            });
        }
        return result;
    }, [authSession?.deviceName, fileMap, folders]);

    function setAuthField(field, value) {
        setAuthForm((prev) => ({ ...prev, [field]: value }));
    }

    function currentServerUrl() {
        return normalizeServerUrl(authForm.serverUrl || authSession?.serverUrl || DEFAULT_SERVER_URL);
    }

    const forceReauth = React.useCallback((message = "Сессия истекла. Войдите снова") => {
        const serverUrl = normalizeServerUrl(authSession?.serverUrl || authForm.serverUrl || DEFAULT_SERVER_URL);
        setAuthSession({
            authenticated: false,
            serverUrl
        });
        setAuthDevices([]);
        setAuthForm({
            email: "",
            password: "",
            deviceName: "",
            serverUrl
        });
        pushNotice(message, "error");
    }, [authForm.serverUrl, authSession?.serverUrl, pushNotice]);

    function currentDeviceId() {
        const ua = `${navigator.platform || "mobile"}-${navigator.userAgent || "browser"}`;
        const digest = simpleHash(ua).slice(0, 10);
        return `mobile-${digest}`;
    }

    function currentDeviceName() {
        const fromForm = String(authForm.deviceName || "").trim();
        if (fromForm) {
            return fromForm;
        }
        return `${navigator.platform || "Mobile"} Browser`;
    }

    async function requestJson(serverUrl, pathname, { method = "GET", body = null, token = null } = {}) {
        const headers = { "content-type": "application/json" };
        if (token) {
            headers.authorization = `Bearer ${token}`;
        }

        const response = await fetch(`${serverUrl}${pathname}`, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined
        });

        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
            const error = new Error(payload?.error || `Request failed: ${response.status}`);
            error.status = response.status;
            throw error;
        }

        return payload;
    }

    async function authRequest(pathname, options = {}) {
        if (!authSession?.authenticated || !authSession?.accessToken) {
            throw new Error("Требуется вход в аккаунт");
        }

        const serverUrl = normalizeServerUrl(authSession.serverUrl || currentServerUrl());
        try {
            return await requestJson(serverUrl, pathname, {
                ...options,
                token: authSession.accessToken
            });
        } catch (error) {
            if (error.status !== 401 || !authSession.refreshToken) {
                if (error.status === 401) {
                    forceReauth("Сессия истекла. Войдите снова");
                }
                throw error;
            }

            let refreshed = null;
            try {
                refreshed = await requestJson(serverUrl, "/auth/refresh", {
                    method: "POST",
                    body: { refreshToken: authSession.refreshToken }
                });
            } catch (_refreshError) {
                forceReauth("Сессия истекла. Войдите снова");
                throw new Error("Сессия истекла. Войдите снова");
            }

            const nextSession = {
                ...authSession,
                accessToken: refreshed.accessToken,
                serverUrl
            };
            setAuthSession(nextSession);

            try {
                return await requestJson(serverUrl, pathname, {
                    ...options,
                    token: refreshed.accessToken
                });
            } catch (retryError) {
                if (retryError?.status === 401) {
                    forceReauth("Сессия истекла. Войдите снова");
                    throw new Error("Сессия истекла. Войдите снова");
                }
                throw retryError;
            }
        }
    }

    function readableError(error, fallback) {
        const message = String(error?.message || "").trim();
        if (!message) {
            return fallback;
        }
        if (/missing bearer token|invalid token|401/i.test(message)) {
            return "Сессия истекла. Войдите снова";
        }
        if (/failed to fetch|networkerror|network error/i.test(message)) {
            return "Нет подключения к серверу";
        }
        return message;
    }

    async function exportLocalSnapshot() {
        const localItems = await mobileDb.files.orderBy("id").toArray();
        const pathById = buildPathById(localItems, null);

        const snapshotItems = await Promise.all(
            localItems.map(async (item) => {
                const type = item.type === "folder" ? "folder" : "file";
                const content = type === "folder" ? "" : String(item.content || "");
                const checksum = type === "folder" ? "" : await sha256Hex(content);
                const path = normalizePath(pathById.get(item.id) || String(item.name || ""));

                return {
                    path,
                    name: String(item.name || "").trim(),
                    type,
                    content,
                    mimeType: item.mimeType ? String(item.mimeType) : null,
                    checksum,
                    isFavorite: Boolean(item.isFavorite),
                    isDeleted: false,
                    updatedAt: item.updatedAt || new Date().toISOString()
                };
            })
        );

        return snapshotItems.filter((item) => item.path.length > 0 && item.name.length > 0);
    }

    async function importCloudSnapshot(items) {
        const normalizedItems = Array.isArray(items)
            ? items
                .map((item) => {
                    const explicitPath = normalizePath(item?.path || "");
                    const fallbackName = String(item?.name || "").trim();
                    const path = explicitPath || normalizePath(fallbackName);
                    const parts = splitPath(path);
                    const name = parts.length > 0 ? parts[parts.length - 1] : fallbackName;
                    const type = item?.type === "folder" ? "folder" : "file";
                    const content = type === "folder" ? null : String(item?.content || "");
                    const checksum = String(item?.checksum || "").trim();

                    return {
                        path,
                        name,
                        type,
                        content,
                        mimeType: item?.mimeType ? String(item.mimeType) : null,
                        checksum,
                        isFavorite: item?.isFavorite ? 1 : 0,
                        updatedAt: String(item?.updatedAt || new Date().toISOString())
                    };
                })
                .filter((item) => item.path.length > 0 && item.name.length > 0)
            : [];

        const localItems = await mobileDb.files.toArray();
        const localPathById = buildPathById(localItems, "root");
        const localByKey = new Map();
        for (const item of localItems) {
            const path = normalizePath(localPathById.get(item.id) || String(item.name || ""));
            localByKey.set(`${item.type}:${path}`, item);
        }

        const localChecksumById = new Map();
        for (const item of localItems) {
            if (item.type !== "file") {
                continue;
            }
            localChecksumById.set(item.id, await sha256Hex(String(item.content || "")));
        }

        const touchedKeys = new Set();
        let changedCount = 0;
        const folderIdByPath = new Map([["", null]]);

        const folders = normalizedItems
            .filter((item) => item.type === "folder")
            .sort((a, b) => splitPath(a.path).length - splitPath(b.path).length || a.path.localeCompare(b.path));
        const filesToSync = normalizedItems.filter((item) => item.type === "file");

        await mobileDb.transaction("rw", mobileDb.files, mobileDb.syncQueue, async () => {
            async function ensureFolder(pathValue, sample) {
                const normalizedPath = normalizePath(pathValue);
                if (!normalizedPath) {
                    return null;
                }
                if (folderIdByPath.has(normalizedPath)) {
                    return folderIdByPath.get(normalizedPath);
                }

                const parts = splitPath(normalizedPath);
                const folderName = parts[parts.length - 1] || "Folder";
                const parentPath = parts.slice(0, -1).join("/");
                const parentId = await ensureFolder(parentPath, null);
                const key = `folder:${normalizedPath}`;
                const existing = localByKey.get(key);

                if (existing) {
                    const patch = {};
                    if (String(existing.name || "") !== folderName) {
                        patch.name = folderName;
                    }
                    if ((existing.parentId ?? null) !== (parentId ?? null)) {
                        patch.parentId = parentId;
                    }
                    if (Number(existing.isFavorite || 0) !== Number(sample?.isFavorite || 0)) {
                        patch.isFavorite = sample?.isFavorite ? 1 : 0;
                    }
                    if (Object.keys(patch).length > 0) {
                        patch.updatedAt = sample?.updatedAt || new Date().toISOString();
                        await mobileDb.files.update(existing.id, patch);
                        changedCount += 1;
                    }

                    folderIdByPath.set(normalizedPath, existing.id);
                    touchedKeys.add(key);
                    return existing.id;
                }

                const nextId = await mobileDb.files.add({
                    name: folderName,
                    type: "folder",
                    content: null,
                    mimeType: null,
                    parentId,
                    isFavorite: sample?.isFavorite ? 1 : 0,
                    updatedAt: sample?.updatedAt || new Date().toISOString()
                });
                changedCount += 1;
                folderIdByPath.set(normalizedPath, nextId);
                touchedKeys.add(key);
                return nextId;
            }

            for (const folder of folders) {
                await ensureFolder(folder.path, folder);
            }

            for (const remoteFile of filesToSync) {
                const parts = splitPath(remoteFile.path);
                const fileName = parts[parts.length - 1] || remoteFile.name;
                const parentPath = parts.slice(0, -1).join("/");
                const parentId = await ensureFolder(parentPath, null);
                const key = `file:${remoteFile.path}`;
                const existing = localByKey.get(key);

                if (existing) {
                    const remoteChecksum = remoteFile.checksum || await sha256Hex(String(remoteFile.content || ""));
                    const currentChecksum = localChecksumById.get(existing.id) || await sha256Hex(String(existing.content || ""));
                    const patch = {};

                    if (String(existing.name || "") !== fileName) {
                        patch.name = fileName;
                    }
                    if ((existing.parentId ?? null) !== (parentId ?? null)) {
                        patch.parentId = parentId;
                    }
                    if (Number(existing.isFavorite || 0) !== Number(remoteFile.isFavorite || 0)) {
                        patch.isFavorite = remoteFile.isFavorite ? 1 : 0;
                    }
                    if (currentChecksum !== remoteChecksum) {
                        patch.content = String(remoteFile.content || "");
                        patch.mimeType = remoteFile.mimeType || null;
                    }

                    if (Object.keys(patch).length > 0) {
                        patch.updatedAt = remoteFile.updatedAt || new Date().toISOString();
                        await mobileDb.files.update(existing.id, patch);
                        changedCount += 1;
                    }

                    touchedKeys.add(key);
                    continue;
                }

                await mobileDb.files.add({
                    name: fileName,
                    type: "file",
                    content: String(remoteFile.content || ""),
                    mimeType: remoteFile.mimeType || null,
                    parentId,
                    isFavorite: remoteFile.isFavorite ? 1 : 0,
                    updatedAt: remoteFile.updatedAt || new Date().toISOString()
                });
                changedCount += 1;
                touchedKeys.add(key);
            }

            for (const local of localItems) {
                const localPath = normalizePath(localPathById.get(local.id) || String(local.name || ""));
                const key = `${local.type}:${localPath}`;
                if (!touchedKeys.has(key)) {
                    await mobileDb.files.delete(local.id);
                    changedCount += 1;
                }
            }
        });

        await refresh();
        return changedCount;
    }

    async function handleCloudSync({ notifyWhenEmpty = true } = {}) {
        try {
            const localItems = await exportLocalSnapshot();
            const snapshot = await authRequest("/drive/sync", {
                method: "POST",
                body: {
                    source: "mobile",
                    deviceId: authSession?.deviceId || currentDeviceId(),
                    items: localItems
                }
            });
            const hasRemoteData = Boolean(snapshot?.updatedAt) || (Array.isArray(snapshot?.items) && snapshot.items.length > 0);
            if (!hasRemoteData) {
                if (notifyWhenEmpty) {
                    pushNotice("Облачный снимок пока пуст", "info");
                }
                return;
            }

            const count = await importCloudSnapshot(snapshot.items || []);
            pushNotice(`Синхронизировано изменений: ${count}`, "success");
        } catch (error) {
            pushNotice(`Не удалось выполнить синхронизацию: ${readableError(error, "ошибка синхронизации")}`, "error");
        }
    }

    async function handleRegister() {
        const email = String(authForm.email || "").trim().toLowerCase();
        const password = String(authForm.password || "");
        if (!email.includes("@")) {
            pushNotice("Укажите корректный email", "error");
            return;
        }
        if (password.length < 8) {
            pushNotice("Пароль должен быть не короче 8 символов", "error");
            return;
        }

        setAuthBusy(true);
        try {
            const serverUrl = currentServerUrl();
            const keys = await generateBrowserKeyBundle(password);
            const result = await requestJson(serverUrl, "/auth/register", {
                method: "POST",
                body: {
                    email,
                    password,
                    publicKey: keys.publicKeyPem,
                    encryptedPrivateKey: keys.encryptedPrivateKey,
                    deviceId: currentDeviceId(),
                    deviceName: currentDeviceName(),
                    devicePublicKey: keys.publicKeyPem
                }
            });

            const nextSession = {
                authenticated: true,
                accessToken: result.accessToken,
                refreshToken: result.refreshToken,
                user: result.user,
                keyVersion: result.keyVersion || 1,
                deviceId: currentDeviceId(),
                deviceName: currentDeviceName(),
                serverUrl
            };

            setAuthSession(nextSession);
            setAuthForm((prev) => ({
                ...prev,
                email: "",
                password: "",
                deviceName: "",
                serverUrl
            }));
            pushNotice("Аккаунт создан. Выполнен вход", "success");
            await refreshDevices(nextSession);
            await handleCloudSync({ notifyWhenEmpty: false });
            await refresh();
        } catch (error) {
            pushNotice(`Регистрация не выполнена: ${readableError(error, "проверьте данные")}`, "error");
        } finally {
            setAuthBusy(false);
        }
    }

    async function handleLogin() {
        const email = String(authForm.email || "").trim().toLowerCase();
        const password = String(authForm.password || "");
        if (!email.includes("@")) {
            pushNotice("Укажите корректный email", "error");
            return;
        }
        if (!password) {
            pushNotice("Введите пароль", "error");
            return;
        }

        setAuthBusy(true);
        try {
            const serverUrl = currentServerUrl();
            const result = await requestJson(serverUrl, "/auth/login", {
                method: "POST",
                body: {
                    email,
                    password,
                    deviceId: currentDeviceId(),
                    deviceName: currentDeviceName()
                }
            });

            const nextSession = {
                authenticated: true,
                accessToken: result.accessToken,
                refreshToken: result.refreshToken,
                user: result.user,
                keyVersion: result.keyVersion || 1,
                deviceId: currentDeviceId(),
                deviceName: currentDeviceName(),
                serverUrl
            };

            setAuthSession(nextSession);
            setAuthForm((prev) => ({
                ...prev,
                email: "",
                password: "",
                deviceName: "",
                serverUrl
            }));
            pushNotice("Вход выполнен", "success");
            await refreshDevices(nextSession);
            await handleCloudSync({ notifyWhenEmpty: false });
            await refresh();
        } catch (error) {
            pushNotice(`Вход не выполнен: ${readableError(error, "проверьте email и пароль")}`, "error");
        } finally {
            setAuthBusy(false);
        }
    }

    function handleLogout() {
        const serverUrl = currentServerUrl();
        setAuthSession({
            authenticated: false,
            serverUrl
        });
        setAuthDevices([]);
        setAuthForm({
            email: "",
            password: "",
            deviceName: "",
            serverUrl
        });
        pushNotice("Вы вышли из аккаунта", "success");
    }

    async function refreshDevices(sessionOverride = null) {
        const session = sessionOverride || authSession;
        if (!session?.authenticated) {
            setAuthDevices([]);
            return;
        }

        try {
            const devices = await requestJson(
                normalizeServerUrl(session.serverUrl || DEFAULT_SERVER_URL),
                "/auth/devices",
                {
                    method: "GET",
                    token: session.accessToken
                }
            );
            setAuthDevices(Array.isArray(devices?.devices) ? devices.devices : []);
        } catch (error) {
            pushNotice(`Не удалось загрузить устройства: ${readableError(error, "повторите позже")}`, "error");
        }
    }

    async function handleRevokeDevice(deviceId) {
        if (!deviceId || !authSession?.authenticated) {
            return;
        }

        const confirmed = window.confirm(`Отозвать устройство ${deviceId}?`);
        if (!confirmed) {
            return;
        }

        try {
            await authRequest("/auth/devices/revoke", {
                method: "POST",
                body: { deviceId }
            });
            await refreshDevices();
            pushNotice("Устройство отозвано", "success");
        } catch (error) {
            pushNotice(`Не удалось отозвать устройство: ${readableError(error, "повторите позже")}`, "error");
        }
    }

    React.useEffect(() => {
        if (authSession?.authenticated) {
            refreshDevices();
        }
    }, [authSession?.authenticated]);

    async function queueSyncAction(action, status = "pending") {
        await mobileDb.syncQueue.add({
            action,
            status,
            createdAt: new Date().toISOString()
        });
    }

    async function handleProcessQueue() {
        const pendingTasks = queue.filter((task) => task.status === "pending");
        for (const task of pendingTasks) {
            await mobileDb.syncQueue.update(task.id, { status: "completed" });
        }
        await refresh();
        pushNotice(
            pendingTasks.length > 0
                ? `Очередь обработана: ${pendingTasks.length}`
                : "Нет задач в очереди",
            "success"
        );
    }

    async function addIncomingFile(file, sourceTag) {
        const content = await fileToDataUrl(file);
        await mobileDb.files.add({
            name: file.name,
            type: "file",
            content,
            mimeType: file.type || "application/octet-stream",
            parentId: currentFolderId,
            isFavorite: 0,
            updatedAt: new Date().toISOString()
        });
        await queueSyncAction(`${sourceTag} ${file.name}`);
    }

    async function importIncomingFiles(fileList, sourceTag) {
        const filesToImport = Array.from(fileList || []);
        if (filesToImport.length === 0) {
            return 0;
        }

        for (const file of filesToImport) {
            await addIncomingFile(file, sourceTag);
        }

        await refresh();
        setTab("files");
        return filesToImport.length;
    }

    React.useEffect(() => {
        if (!window.launchQueue || typeof window.launchQueue.setConsumer !== "function") {
            return;
        }

        window.launchQueue.setConsumer(async (launchParams) => {
            const handles = Array.isArray(launchParams?.files) ? launchParams.files : [];
            if (!handles.length) {
                return;
            }

            const imported = [];
            for (const handle of handles) {
                try {
                    const file = await handle.getFile();
                    imported.push(file);
                } catch (_error) {
                    // Ignore broken handle and continue with others.
                }
            }

            const count = await importIncomingFiles(imported, "share-target");
            if (count > 0) {
                pushNotice(`Получено файлов через Share Target: ${count}`, "success");
            }
        });
    }, [refresh]);

    React.useEffect(() => {
        if (window.location.pathname !== "/share-target") {
            return;
        }

        const query = new URLSearchParams(window.location.search);
        const fallbackTitle = query.get("title") || query.get("text") || query.get("url");
        if (fallbackTitle) {
            pushNotice("Share Target открыт без файлов", "error");
            setTab("home");
        }

        if (window.history && typeof window.history.replaceState === "function") {
            window.history.replaceState(null, "", "/");
        }
    }, []);

    async function handleImportFiles(event) {
        const fileList = Array.from(event.target.files || []);
        const count = await importIncomingFiles(fileList, "import");

        event.target.value = "";
        if (count > 0) {
            pushNotice(`Импортировано файлов: ${count}`, "success");
        }
    }

    async function handleCameraCapture(event) {
        const file = event.target.files?.[0];
        if (!file) {
            return;
        }

        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const renamed = new File([file], `capture-${stamp}.jpg`, {
            type: file.type || "image/jpeg"
        });
        await addIncomingFile(renamed, "camera capture");
        await refresh();
        setTab("files");

        event.target.value = "";
        pushNotice("Фото добавлено в локальное хранилище", "success");
    }

    async function handleExportSelected() {
        if (!selectedFile || selectedFile.type !== "file") {
            pushNotice("Выберите файл для экспорта", "error");
            return;
        }

        const blob = dataFieldToBlob(selectedFile.content, selectedFile.mimeType);
        if (!blob) {
            pushNotice("Для этого файла экспорт не поддерживается", "error");
            return;
        }

        if (navigator.share && navigator.canShare) {
            const file = new File([blob], selectedFile.name, {
                type: selectedFile.mimeType || "application/octet-stream"
            });

            if (navigator.canShare({ files: [file] })) {
                try {
                    await navigator.share({
                        title: selectedFile.name,
                        text: "Exported from CodeMate Mobile",
                        files: [file]
                    });
                    await queueSyncAction(`export ${selectedFile.name}`, "completed");
                    pushNotice("Файл отправлен через системный share", "success");
                    return;
                } catch (_error) {
                    // Fallback to download link.
                }
            }
        }

        const link = document.createElement("a");
        const url = URL.createObjectURL(blob);
        link.href = url;
        link.download = selectedFile.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        await queueSyncAction(`export ${selectedFile.name}`, "completed");
        pushNotice("Файл сохранен", "success");
    }

    function openCreateFolderDialog() {
        setItemDialog({
            open: true,
            mode: "create-folder",
            name: "",
            targetId: null,
            title: "Новая папка"
        });
    }

    function openRenameDialog(item) {
        if (!item) {
            return;
        }

        setItemDialog({
            open: true,
            mode: "rename",
            name: item.name || "",
            targetId: item.id,
            title: "Переименовать"
        });
    }

    function closeItemDialog() {
        setItemDialog((prev) => ({ ...prev, open: false }));
    }

    function closeMoveDialog() {
        setMoveDialog({
            open: false,
            itemId: null,
            targetFolderId: "root",
            options: []
        });
    }

    async function handleSubmitItemDialog() {
        const nextName = String(itemDialog.name || "").trim();
        if (!nextName) {
            pushNotice("Введите название", "error");
            return;
        }

        if (itemDialog.mode === "create-folder") {
            await mobileDb.files.add({
                name: nextName,
                type: "folder",
                content: null,
                mimeType: null,
                parentId: currentFolderId,
                isFavorite: 0,
                updatedAt: new Date().toISOString()
            });
            await queueSyncAction(`create-folder ${nextName}`);
            await refresh();
            pushNotice(`Папка создана: ${nextName}`, "success");
            closeItemDialog();
            return;
        }

        if (itemDialog.mode === "rename" && itemDialog.targetId != null) {
            await mobileDb.files.update(itemDialog.targetId, {
                name: nextName,
                updatedAt: new Date().toISOString()
            });
            await queueSyncAction(`rename ${nextName}`);
            await refresh();
            pushNotice(`Элемент переименован: ${nextName}`, "success");
            closeItemDialog();
        }
    }

    function collectDescendantFolderIds(folderId) {
        const descendants = new Set();
        const stack = [folderId];

        while (stack.length > 0) {
            const current = stack.pop();
            if (descendants.has(current)) {
                continue;
            }
            descendants.add(current);

            for (const child of files) {
                if ((child.parentId ?? null) === current && child.type === "folder") {
                    stack.push(child.id);
                }
            }
        }

        return descendants;
    }

    function openMoveDialog(item) {
        if (!item) {
            return;
        }

        const availableFolders = destinationFolders.filter((folder) => {
            const targetFolderId = folder.id === "root" ? null : Number(folder.id);
            if (targetFolderId === item.id) {
                return false;
            }
            if ((item.parentId ?? null) === targetFolderId) {
                return false;
            }

            if (item.type === "folder" && targetFolderId != null) {
                const descendants = collectDescendantFolderIds(item.id);
                if (descendants.has(targetFolderId)) {
                    return false;
                }
            }

            return true;
        });

        if (availableFolders.length === 0) {
            pushNotice("Нет доступных папок для перемещения", "error");
            return;
        }

        const currentParentKey = item.parentId == null ? "root" : String(item.parentId);
        const defaultTarget = availableFolders.some((folder) => String(folder.id) === currentParentKey)
            ? currentParentKey
            : String(availableFolders[0].id);

        setMoveDialog({
            open: true,
            itemId: item.id,
            targetFolderId: defaultTarget,
            options: availableFolders
        });
    }

    async function handleSubmitMoveDialog() {
        const item = files.find((entry) => entry.id === moveDialog.itemId);
        if (!item) {
            closeMoveDialog();
            return;
        }

        const selectedOption = moveDialog.options.find(
            (option) => String(option.id) === String(moveDialog.targetFolderId)
        );
        if (!selectedOption) {
            pushNotice("Выберите папку для перемещения", "error");
            return;
        }

        const targetFolderId = selectedOption.id === "root" ? null : Number(selectedOption.id);

        await mobileDb.files.update(item.id, {
            parentId: targetFolderId,
            updatedAt: new Date().toISOString()
        });
        await queueSyncAction(`move ${item.name}`);
        await refresh();
        closeMoveDialog();
        pushNotice(`Элемент перемещен: ${item.name}`, "success");
    }

    function collectDescendantItemIds(rootFolderId) {
        const toDelete = new Set([rootFolderId]);
        const stack = [rootFolderId];

        while (stack.length > 0) {
            const current = stack.pop();
            for (const item of files) {
                if ((item.parentId ?? null) === current) {
                    if (!toDelete.has(item.id)) {
                        toDelete.add(item.id);
                    }
                    if (item.type === "folder") {
                        stack.push(item.id);
                    }
                }
            }
        }

        return Array.from(toDelete);
    }

    async function handleDeleteSelectedLocal() {
        if (!selectedFile) {
            pushNotice("Выберите элемент для удаления", "error");
            return;
        }

        const isFolder = selectedFile.type === "folder";
        const confirmText = isFolder
            ? `Удалить локально папку ${selectedFile.name} и всё содержимое?`
            : `Удалить локально файл ${selectedFile.name}?`;
        const confirmed = window.confirm(confirmText);
        if (!confirmed) {
            return;
        }

        if (isFolder) {
            const ids = collectDescendantItemIds(selectedFile.id);
            await mobileDb.transaction("rw", mobileDb.files, async () => {
                for (const id of ids) {
                    await mobileDb.files.delete(id);
                }
            });
            await queueSyncAction(`delete-local-folder ${selectedFile.name}`, "pending");
            setSelectedFileId(null);
            if (currentFolderId === selectedFile.id) {
                setCurrentFolderId(null);
            }
            await refresh();
            pushNotice(`Папка удалена локально: ${selectedFile.name}`, "success");
            return;
        }

        await mobileDb.files.delete(selectedFile.id);
        await queueSyncAction(`delete-local-file ${selectedFile.name}`, "pending");
        setSelectedFileId(null);
        await refresh();
        pushNotice(`Файл удалён локально: ${selectedFile.name}`, "success");
    }

    function openFolder(folderId) {
        setCurrentFolderId(folderId == null ? null : Number(folderId));
        const key = folderId == null ? "root" : Number(folderId);
        setExpandedFolderIds((prev) => {
            const next = new Set(prev);
            next.add("root");
            next.add(key);
            return next;
        });
    }

    function renderFolderTree(parentId = null, level = 0) {
        const children = folders
            .filter((item) => (item.parentId ?? null) === (parentId ?? null))
            .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

        if (children.length === 0) {
            return null;
        }

        return (
            <div className="tree-branch">
                {children.map((folder) => {
                    const hasNested = folders.some((item) => (item.parentId ?? null) === folder.id);
                    const isExpanded = expandedFolderIds.has(folder.id);
                    const disclosure = hasNested ? (isExpanded ? "▾" : "▸") : "•";

                    return (
                        <div key={folder.id} className="tree-node-wrap">
                            <button
                                className={currentFolderId === folder.id ? "tree-node active" : "tree-node"}
                                style={{ paddingLeft: `${12 + level * 14}px` }}
                                onClick={() => {
                                    setSelectedFileId(folder.id);
                                    openFolder(folder.id);
                                    if (hasNested) {
                                        if (isExpanded) {
                                            setExpandedFolderIds((prev) => {
                                                const next = new Set(prev);
                                                next.delete(folder.id);
                                                return next;
                                            });
                                        } else {
                                            setExpandedFolderIds((prev) => new Set(prev).add(folder.id));
                                        }
                                    }
                                }}
                            >
                                {`${disclosure} 📁 ${folder.name}`}
                            </button>
                            {hasNested && isExpanded ? renderFolderTree(folder.id, level + 1) : null}
                        </div>
                    );
                })}
            </div>
        );
    }

    async function handleEnableBiometric() {
        if (!compat.webAuthn || !navigator.credentials?.create) {
            pushNotice("Биометрия недоступна в этом браузере", "error");
            return;
        }

        try {
            const challenge = randomBytes(32);
            const userId = randomBytes(16);
            const credential = await navigator.credentials.create({
                publicKey: {
                    challenge,
                    rp: { name: "CodeMate Drive" },
                    user: {
                        id: userId,
                        name: "user@codemate.local",
                        displayName: "CodeMate User"
                    },
                    pubKeyCredParams: [{ type: "public-key", alg: -7 }],
                    authenticatorSelection: {
                        authenticatorAttachment: "platform",
                        userVerification: "preferred"
                    },
                    timeout: 30_000,
                    attestation: "none"
                }
            });

            const credentialId = credential?.rawId ? toBase64Url(credential.rawId) : "";
            if (!credentialId) {
                throw new Error("Credential was not created");
            }

            window.localStorage.setItem("codemate-biometric-enabled", "1");
            window.localStorage.setItem("codemate-biometric-id", credentialId);
            pushNotice("Биометрия включена", "success");
            setUnlockRequired(true);
        } catch (error) {
            pushNotice(`Не удалось включить биометрию: ${readableError(error, "повторите позже")}`, "error");
        }
    }

    async function handleUnlockBiometric() {
        const credentialId = window.localStorage.getItem("codemate-biometric-id");
        if (!credentialId || !compat.webAuthn || !navigator.credentials?.get) {
            pushNotice("Биометрическая разблокировка недоступна", "error");
            return;
        }

        try {
            await navigator.credentials.get({
                publicKey: {
                    challenge: randomBytes(32),
                    allowCredentials: [
                        {
                            id: fromBase64Url(credentialId),
                            type: "public-key"
                        }
                    ],
                    timeout: 30_000,
                    userVerification: "preferred"
                }
            });

            setUnlockRequired(false);
            pushNotice("Устройство разблокировано", "success");
        } catch (error) {
            pushNotice(`Ошибка биометрии: ${readableError(error, "попробуйте еще раз")}`, "error");
        }
    }

    function disableBiometric() {
        window.localStorage.removeItem("codemate-biometric-enabled");
        window.localStorage.removeItem("codemate-biometric-id");
        setUnlockRequired(false);
        pushNotice("Биометрическая разблокировка отключена", "success");
    }

    if (!authSession?.authenticated) {
        return (
            <div className="mobile-shell">
                {notice.message ? (
                    <div className={`notice ${notice.tone === "error" ? "danger" : notice.tone === "success" ? "success" : ""}`}>
                        <span>{notice.message}</span>
                        <button
                            type="button"
                            className="notice-close"
                            onClick={() => setNotice((prev) => ({ ...prev, message: "" }))}
                            aria-label="Закрыть уведомление"
                        >
                            x
                        </button>
                    </div>
                ) : null}

                <main className="mobile-content auth-only-content">
                    <section className="list-block auth-only-card">
                        <h2>Вход в CodeMate Drive</h2>
                        <p className="muted">Для доступа к файлам войдите или создайте аккаунт.</p>
                        <div className="actions-column">
                            <input
                                className="form-input"
                                placeholder="Email"
                                type="email"
                                value={authForm.email}
                                onChange={(event) => setAuthField("email", event.target.value)}
                                disabled={authBusy}
                                autoComplete="off"
                                autoCapitalize="none"
                                autoCorrect="off"
                                spellCheck={false}
                            />
                            <input
                                className="form-input"
                                placeholder="Пароль"
                                type="password"
                                value={authForm.password}
                                onChange={(event) => setAuthField("password", event.target.value)}
                                disabled={authBusy}
                                autoComplete="new-password"
                                autoCapitalize="none"
                                autoCorrect="off"
                                spellCheck={false}
                            />
                            <input
                                className="form-input"
                                placeholder="Имя устройства (опционально)"
                                value={authForm.deviceName}
                                onChange={(event) => setAuthField("deviceName", event.target.value)}
                                disabled={authBusy}
                                autoComplete="off"
                                autoCapitalize="none"
                                autoCorrect="off"
                                spellCheck={false}
                            />
                            <div className="actions-row two">
                                <button className="nav-btn active" onClick={handleLogin} disabled={authBusy}>
                                    {authBusy ? "..." : "Войти"}
                                </button>
                                <button className="nav-btn" onClick={handleRegister} disabled={authBusy}>
                                    {authBusy ? "..." : "Регистрация"}
                                </button>
                            </div>
                        </div>
                    </section>
                </main>
            </div>
        );
    }

    return (
        <div className="mobile-shell">
            <header className="mobile-header">
                <div>
                    <h1>CodeMate Drive</h1>
                    <p className="header-subtitle">Secure offline workspace</p>
                </div>
                <div className="header-badges">
                    <span className="chip">Offline-first PWA</span>
                    <span className={authSession?.authenticated ? "chip info" : "chip danger"}>
                        {authSession?.authenticated ? "Auth on" : "Auth off"}
                    </span>
                </div>
            </header>

            {unlockRequired && (
                <section className="auth-overlay">
                    <div className="auth-card">
                        <h2>Biometric Lock</h2>
                        <p>Подтвердите личность для доступа к локальным данным.</p>
                        <button className="nav-btn active" onClick={handleUnlockBiometric}>Разблокировать</button>
                        <button className="nav-btn" onClick={disableBiometric}>Отключить биометрию</button>
                    </div>
                </section>
            )}

            {notice.message ? (
                <div className={`notice ${notice.tone === "error" ? "danger" : notice.tone === "success" ? "success" : ""}`}>
                    <span>{notice.message}</span>
                    <button
                        type="button"
                        className="notice-close"
                        onClick={() => setNotice((prev) => ({ ...prev, message: "" }))}
                        aria-label="Закрыть уведомление"
                    >
                        x
                    </button>
                </div>
            ) : null}

            <main className="mobile-content">
                {tab === "home" && (
                    <section className="card-grid">
                        <article className="card hero-card">
                            <h2>Сегодня</h2>
                            <div className="hero-stats">
                                <div>
                                    <span>Файлы</span>
                                    <strong>{files.length}</strong>
                                </div>
                                <div>
                                    <span>Избранное</span>
                                    <strong>{favorites.length}</strong>
                                </div>
                                <div>
                                    <span>Очередь</span>
                                    <strong>{queue.length}</strong>
                                </div>
                            </div>
                        </article>

                        <article className="card">
                            <h2>Последние файлы</h2>
                            {files.slice(0, 4).map((item) => (
                                <p key={item.id}>{item.name}</p>
                            ))}
                        </article>
                        <article className="card">
                            <h2>Избранное</h2>
                            {favorites.length === 0 ? <p>Нет избранного</p> : favorites.map((item) => <p key={item.id}>{item.name}</p>)}
                        </article>
                        <article className="card">
                            <h2>Очередь синхронизации</h2>
                            {queue.slice(0, 4).map((task) => (
                                <p key={task.id}>{task.action} ({task.status})</p>
                            ))}
                        </article>
                        <article className="card">
                            <h2>Быстрые действия</h2>
                            <div className="actions-row">
                                <button className="nav-btn" onClick={() => importInputRef.current?.click()} disabled={!hasAnyImportPath}>Импорт</button>
                                <button className="nav-btn" onClick={() => cameraInputRef.current?.click()} disabled={!compat.cameraCapture}>Камера</button>
                                <button className="nav-btn" onClick={handleExportSelected} disabled={!selectedFile}>Экспорт</button>
                            </div>
                            <div className="actions-row two">
                                <button className="nav-btn" onClick={handleProcessQueue}>Обработать очередь</button>
                                <button className="nav-btn" onClick={refresh}>Обновить</button>
                            </div>
                            <div className="actions-row two">
                                <button className="nav-btn" onClick={() => handleCloudSync({ notifyWhenEmpty: true })}>
                                    Синхронизировать
                                </button>
                            </div>
                        </article>
                    </section>
                )}

                {tab === "files" && (
                    <section className="list-block">
                        <h2>Файловое хранилище</h2>
                        <input
                            className="form-input"
                            placeholder="Поиск по всему хранилищу (например *.png или photo.png)"
                            value={searchDraft}
                            onChange={(event) => setSearchDraft(event.target.value)}
                        />
                        <p className="muted">
                            {isGlobalSearchMode
                                ? `Глобальный поиск: ${visibleItems.length} результатов`
                                : `Папка: ${visibleItems.length} элементов`}
                        </p>
                        <div className="actions-row">
                            <button className="nav-btn" onClick={() => importInputRef.current?.click()}>Импорт</button>
                            <button className="nav-btn" onClick={() => cameraInputRef.current?.click()} disabled={!compat.cameraCapture}>Снять фото</button>
                            <button className="nav-btn" onClick={openCreateFolderDialog}>Новая папка</button>
                        </div>

                        <div className="path-bar">
                            {folderPath.map((node) => (
                                <button
                                    key={String(node.id)}
                                    className="path-part"
                                    onClick={() => openFolder(node.id === "root" ? null : node.id)}
                                >
                                    {node.id === folderPath[folderPath.length - 1]?.id ? node.name : `${node.name} /`}
                                </button>
                            ))}
                        </div>

                        <div className="files-layout-mobile">
                            <div className="files-left-mobile">
                                <h3>Разделы</h3>
                                <div className="menu-mini">
                                    <button className="menu-mini-item active">Локальное дерево</button>
                                </div>
                                <h3>Древо папок</h3>
                                <button
                                    className={currentFolderId == null ? "tree-node active" : "tree-node"}
                                    onClick={() => {
                                        if (expandedFolderIds.has("root")) {
                                            setExpandedFolderIds((prev) => {
                                                const next = new Set(prev);
                                                next.delete("root");
                                                return next;
                                            });
                                            return;
                                        }
                                        setExpandedFolderIds((prev) => new Set(prev).add("root"));
                                        openFolder(null);
                                    }}
                                >
                                    {`${expandedFolderIds.has("root") ? "▾" : "▸"} 📱 ${authSession?.deviceName || "Mobile device"}`}
                                </button>
                                {expandedFolderIds.has("root") ? renderFolderTree(null, 1) : null}
                            </div>

                            <div className="files-right-mobile">
                                <h3>Содержимое</h3>
                                <div className="actions-row">
                                    <button className="nav-btn" onClick={handleExportSelected} disabled={!selectedFile}>Экспорт</button>
                                    <button className="nav-btn" onClick={() => openFolder(null)}>В корень</button>
                                    <button className="nav-btn" onClick={() => openRenameDialog(selectedFile)} disabled={!selectedFile}>Переименовать</button>
                                    <button className="nav-btn" onClick={() => openMoveDialog(selectedFile)} disabled={!selectedFile}>Переместить...</button>
                                    <button className="nav-btn danger" onClick={handleDeleteSelectedLocal} disabled={!selectedFile}>Удалить локально</button>
                                </div>

                                {visibleItems.map((item) => (
                                    <button
                                        className={selectedFileId === item.id ? "list-row selected" : "list-row"}
                                        key={item.id}
                                        onContextMenu={(event) => {
                                            event.preventDefault();
                                            setSelectedFileId(item.id);
                                            openMoveDialog(item);
                                        }}
                                        onClick={() => {
                                            setSelectedFileId(item.id);
                                            if (item.type === "folder") {
                                                openFolder(item.id);
                                            }
                                        }}
                                    >
                                        <div className="list-row-main">
                                            <strong>{item.name}</strong>
                                            <span>{item.type}</span>
                                        </div>
                                        <span className="muted">{item.updatedAt ? new Date(item.updatedAt).toLocaleDateString() : ""}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        {selectedFile && selectedFile.type === "file" && (
                            <div className="preview-box">
                                <h3>{selectedFile.name}</h3>
                                {String(selectedFile.mimeType || "").startsWith("image/") && selectedFile.content ? (
                                    <img className="preview-image" src={selectedFile.content} alt={selectedFile.name} />
                                ) : String(selectedFile.mimeType || "") === "application/pdf" && selectedFile.content ? (
                                    <iframe className="preview-pdf" src={selectedFile.content} title={selectedFile.name} />
                                ) : isTextLikeFile(selectedFile.name, selectedFile.mimeType) ? (
                                    <pre className="preview-text">{dataFieldToText(selectedFile.content) || "Пустой текстовый файл"}</pre>
                                ) : (
                                    <p className="muted">Бинарный файл: {selectedFile.mimeType || "unknown"}</p>
                                )}
                            </div>
                        )}

                    </section>
                )}

                {tab === "profile" && (
                    <section className="list-block">
                        <h2>Профиль</h2>
                        <React.Fragment>
                            <div className="list-row">
                                <div className="list-row-main">
                                    <strong>{authSession.user?.email || "unknown"}</strong>
                                    <span>{authDevices.length} устройства подключено</span>
                                </div>
                                <span className="chip info">active</span>
                            </div>
                            <div className="actions-row two">
                                <button className="nav-btn" onClick={() => refreshDevices()}>Обновить устройства</button>
                                <button className="nav-btn" onClick={handleLogout}>Выйти</button>
                            </div>
                            <div className="actions-row two">
                                <button className="nav-btn" onClick={() => handleCloudSync({ notifyWhenEmpty: true })}>
                                    Синхронизировать
                                </button>
                            </div>
                            {authDevices.map((device) => (
                                <div className="list-row" key={`${device.deviceId}-${device.createdAt || "na"}`}>
                                    <div className="list-row-main">
                                        <strong>{device.deviceName || device.deviceId}</strong>
                                        <span>{device.revoked ? "revoked" : "active"}</span>
                                    </div>
                                    {!device.revoked && device.deviceId !== authSession.deviceId ? (
                                        <button className="nav-btn danger" onClick={() => handleRevokeDevice(device.deviceId)}>
                                            Revoke
                                        </button>
                                    ) : (
                                        <span className="chip">current</span>
                                    )}
                                </div>
                            ))}
                        </React.Fragment>

                        <div className="list-row">
                            <div className="list-row-main">
                                <strong>Шифрование</strong>
                                <span>Включено (E2E)</span>
                            </div>
                            <span className="chip">enabled</span>
                        </div>
                        <div className="actions-row">
                            <button className="nav-btn" onClick={handleEnableBiometric} disabled={!compat.webAuthn}>Включить биометрию</button>
                            <button className="nav-btn" onClick={disableBiometric}>Выключить биометрию</button>
                        </div>
                        <div className="compat-block">
                            <h3>Совместимость устройства</h3>
                            <p>Share Target: {compat.shareTarget ? "supported" : "not supported"}</p>
                            <p>Web Share files: {compat.shareFiles ? "supported" : "fallback to download"}</p>
                            <p>Camera capture: {compat.cameraCapture ? "supported" : "file picker only"}</p>
                            <p>Biometric (WebAuthn): {compat.webAuthn ? "supported" : "not supported"}</p>
                            <p>Service Worker: {compat.serviceWorker ? "supported" : "not supported"}</p>
                        </div>
                    </section>
                )}
            </main>

            <input
                ref={importInputRef}
                type="file"
                multiple
                className="hidden-input"
                onChange={handleImportFiles}
                accept="*/*"
            />
            <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden-input"
                onChange={handleCameraCapture}
            />

            {itemDialog.open ? (
                <div className="modal-backdrop mobile-modal-backdrop">
                    <div className="modal-card mobile-modal-card">
                        <h3>{itemDialog.title || "Операция"}</h3>
                        <input
                            className="form-input"
                            placeholder="Название"
                            value={itemDialog.name}
                            onChange={(event) =>
                                setItemDialog((prev) => ({ ...prev, name: event.target.value }))
                            }
                            autoFocus
                        />
                        <div className="actions-row two">
                            <button className="nav-btn active" onClick={handleSubmitItemDialog}>Сохранить</button>
                            <button className="nav-btn" onClick={closeItemDialog}>Отмена</button>
                        </div>
                    </div>
                </div>
            ) : null}

            {moveDialog.open ? (
                <div className="modal-backdrop mobile-modal-backdrop">
                    <div className="modal-card mobile-modal-card">
                        <h3>Переместить элемент</h3>
                        <p className="muted">Выберите папку назначения</p>
                        <div className="move-options">
                            {moveDialog.options.map((option) => (
                                <label key={String(option.id)} className="move-option-row">
                                    <input
                                        type="radio"
                                        name="move-destination"
                                        value={String(option.id)}
                                        checked={String(moveDialog.targetFolderId) === String(option.id)}
                                        onChange={(event) =>
                                            setMoveDialog((prev) => ({
                                                ...prev,
                                                targetFolderId: event.target.value
                                            }))
                                        }
                                    />
                                    <span>{option.label}</span>
                                </label>
                            ))}
                        </div>
                        <div className="actions-row two">
                            <button className="nav-btn active" onClick={handleSubmitMoveDialog}>Переместить</button>
                            <button className="nav-btn" onClick={closeMoveDialog}>Отмена</button>
                        </div>
                    </div>
                </div>
            ) : null}

            <nav className="mobile-nav">
                {TABS.map((item) => (
                    <button
                        key={item.key}
                        className={tab === item.key ? "nav-btn active" : "nav-btn"}
                        onClick={() => setTab(item.key)}
                    >
                        {item.label}
                    </button>
                ))}
            </nav>
        </div>
    );
}

function normalizePath(value) {
    return String(value || "")
        .trim()
        .replace(/\\+/g, "/")
        .replace(/^\/+|\/+$/g, "");
}

function splitPath(pathValue) {
    const normalized = normalizePath(pathValue);
    if (!normalized) {
        return [];
    }
    return normalized.split("/").filter(Boolean);
}

function buildPathById(items, rootSentinel = null) {
    const byId = new Map();
    const cache = new Map();
    for (const item of items || []) {
        byId.set(Number(item.id), item);
    }

    function resolve(item) {
        const id = Number(item?.id || 0);
        if (id > 0 && cache.has(id)) {
            return cache.get(id);
        }

        const name = String(item?.name || "").trim();
        const parentId = item?.parentId == null ? rootSentinel : Number(item.parentId);
        let path = normalizePath(name);

        if (parentId !== rootSentinel && parentId != null) {
            const parent = byId.get(Number(parentId));
            if (parent && parent.type === "folder") {
                const parentPath = resolve(parent);
                path = normalizePath(parentPath ? `${parentPath}/${name}` : name);
            }
        }

        if (id > 0) {
            cache.set(id, path);
        }
        return path;
    }

    for (const item of items || []) {
        resolve(item);
    }

    return cache;
}

async function sha256Hex(value) {
    const bytes = new TextEncoder().encode(String(value || ""));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const arr = new Uint8Array(digest);
    let hex = "";
    for (const byte of arr) {
        hex += byte.toString(16).padStart(2, "0");
    }
    return hex;
}

function matchesSearch(itemName, search) {
    const name = String(itemName || "").toLowerCase();
    const needle = String(search || "").toLowerCase().trim();
    if (!needle) {
        return true;
    }

    // Pattern search by extension, e.g. *.png
    if (needle.startsWith("*.") && needle.length > 2) {
        return name.endsWith(`.${needle.slice(2)}`);
    }

    // Exact filename query with extension, e.g. photo.png
    if (/^[^*?\s]+\.[^*?\s]+$/.test(needle)) {
        return name === needle;
    }

    return name.includes(needle);
}

function loadStoredAuthSession() {
    try {
        const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
        if (!raw) {
            return { authenticated: false, serverUrl: DEFAULT_SERVER_URL };
        }
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object") {
            return { authenticated: false, serverUrl: DEFAULT_SERVER_URL };
        }
        return {
            authenticated: Boolean(parsed.authenticated && parsed.accessToken),
            accessToken: parsed.accessToken || null,
            refreshToken: parsed.refreshToken || null,
            user: parsed.user || null,
            keyVersion: parsed.keyVersion || null,
            deviceId: parsed.deviceId || null,
            deviceName: parsed.deviceName || null,
            serverUrl: normalizeServerUrl(parsed.serverUrl || DEFAULT_SERVER_URL)
        };
    } catch (_error) {
        return { authenticated: false, serverUrl: DEFAULT_SERVER_URL };
    }
}

function persistAuthSession(session) {
    try {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session || { authenticated: false }));
    } catch (_error) {
        // Ignore persistence errors in private mode.
    }
}

function normalizeServerUrl(value) {
    const raw = String(value || "").trim();
    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
    try {
        const parsed = new URL(withProtocol);
        parsed.pathname = "";
        parsed.search = "";
        parsed.hash = "";
        return String(parsed).replace(/\/$/, "");
    } catch (_error) {
        return DEFAULT_SERVER_URL;
    }
}

function resolveDefaultServerUrl() {
    if (typeof window !== "undefined" && window?.location?.protocol === "http:") {
        return "http://server.codematedrive.website";
    }
    return "https://server.codematedrive.website";
}

async function generateBrowserKeyBundle(password) {
    const subtle = window.crypto?.subtle;
    if (!subtle) {
        throw new Error("Web Crypto API недоступен. Для регистрации откройте приложение по HTTPS (или localhost) в современном браузере.");
    }

    const pair = await subtle.generateKey(
        {
            name: "RSA-OAEP",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256"
        },
        true,
        ["encrypt", "decrypt"]
    );

    const publicSpki = await subtle.exportKey("spki", pair.publicKey);
    const privatePkcs8 = await subtle.exportKey("pkcs8", pair.privateKey);

    const publicKeyPem = toPem("PUBLIC KEY", publicSpki);
    const privateKeyPem = toPem("PRIVATE KEY", privatePkcs8);
    const encryptedPrivateKey = await encryptPrivateKeyPayload(privateKeyPem, password);

    return {
        publicKeyPem,
        encryptedPrivateKey
    };
}

async function encryptPrivateKeyPayload(privatePem, password) {
    const subtle = window.crypto?.subtle;
    if (!subtle) {
        throw new Error("Web Crypto API недоступен. Для регистрации откройте приложение по HTTPS (или localhost) в современном браузере.");
    }

    const textEncoder = new TextEncoder();
    const keyMaterial = await subtle.importKey(
        "raw",
        textEncoder.encode(String(password || "")),
        "PBKDF2",
        false,
        ["deriveKey"]
    );

    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = await subtle.deriveKey(
        {
            name: "PBKDF2",
            salt,
            iterations: 120000,
            hash: "SHA-256"
        },
        keyMaterial,
        {
            name: "AES-GCM",
            length: 256
        },
        false,
        ["encrypt"]
    );

    const cipherBuffer = await subtle.encrypt(
        {
            name: "AES-GCM",
            iv
        },
        key,
        textEncoder.encode(privatePem)
    );

    return JSON.stringify({
        algorithm: "AES-GCM",
        kdf: "PBKDF2-SHA256",
        iterations: 120000,
        salt: toBase64Url(salt),
        iv: toBase64Url(iv),
        ciphertext: toBase64Url(cipherBuffer)
    });
}

function toPem(label, keyBuffer) {
    const bytes = new Uint8Array(keyBuffer);
    let binary = "";
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }
    const base64 = btoa(binary);
    const lines = base64.match(/.{1,64}/g) || [];
    return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
}

function simpleHash(input) {
    let hash = 2166136261;
    const value = String(input || "");
    for (let i = 0; i < value.length; i += 1) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
}

function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
    });
}

function dataFieldToBlob(content, mimeType) {
    if (!content || typeof content !== "string") {
        return null;
    }

    if (content.startsWith("data:")) {
        const comma = content.indexOf(",");
        if (comma < 0) return null;
        const meta = content.slice(5, comma);
        const data = content.slice(comma + 1);
        const resolvedMime = meta.split(";")[0] || mimeType || "application/octet-stream";
        const binary = atob(data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
        }
        return new Blob([bytes], { type: resolvedMime });
    }

    return new Blob([content], { type: mimeType || "text/plain" });
}

function dataFieldToText(content) {
    if (!content || typeof content !== "string") {
        return "";
    }

    if (content.startsWith("data:")) {
        const comma = content.indexOf(",");
        if (comma < 0) return "";
        const meta = content.slice(5, comma).toLowerCase();
        const payload = content.slice(comma + 1);
        try {
            const binary = atob(payload);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i += 1) {
                bytes[i] = binary.charCodeAt(i);
            }

            if (meta.includes("charset=utf-16")) {
                return new TextDecoder("utf-16").decode(bytes);
            }
            return new TextDecoder("utf-8").decode(bytes);
        } catch (_error) {
            return "";
        }
    }

    return content;
}

function isTextLikeFile(name, mimeType) {
    const mime = String(mimeType || "").toLowerCase();
    if (mime.startsWith("text/")) {
        return true;
    }

    const ext = String(name || "").split(".").pop()?.toLowerCase() || "";
    const textExt = ["md", "txt", "json", "js", "ts", "html", "css", "xml", "csv", "log"];
    return textExt.includes(ext);
}

function randomBytes(length) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return bytes;
}

function toBase64Url(arrayBuffer) {
    const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    let binary = "";
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

