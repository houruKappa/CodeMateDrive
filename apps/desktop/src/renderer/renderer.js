let React = window.React;
let createRoot = window.ReactDOM?.createRoot;
const codemateApi = window.codemate;

function renderFatal(message) {
    const root = document.getElementById("root");
    if (!root) {
        return;
    }
    root.innerHTML = `<pre style="color:#fecaca;padding:16px;white-space:pre-wrap;">${message}</pre>`;
}

function loadScript(src) {
    return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        script.async = false;
        script.onload = () => resolve(src);
        script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
        document.head.appendChild(script);
    });
}

async function ensureReactRuntime() {
    if (window.React && window.ReactDOM?.createRoot) {
        return;
    }

    const reactCandidates = [
        "./vendor/react.development.js",
        "../../node_modules/react/umd/react.development.js"
    ];
    const reactDomCandidates = [
        "./vendor/react-dom.development.js",
        "../../node_modules/react-dom/umd/react-dom.development.js"
    ];

    let loadedReact = false;
    for (const src of reactCandidates) {
        try {
            await loadScript(src);
            loadedReact = Boolean(window.React);
            if (loadedReact) {
                break;
            }
        } catch (_error) {
            // try next candidate
        }
    }

    let loadedReactDom = false;
    for (const src of reactDomCandidates) {
        try {
            await loadScript(src);
            loadedReactDom = Boolean(window.ReactDOM?.createRoot);
            if (loadedReactDom) {
                break;
            }
        } catch (_error) {
            // try next candidate
        }
    }

    React = window.React;
    createRoot = window.ReactDOM?.createRoot;
}

function App() {
    const [view, setView] = React.useState("active");
    const [search, setSearch] = React.useState("");
    const [searchDraft, setSearchDraft] = React.useState("");
    const [items, setItems] = React.useState([]);
    const [selectedId, setSelectedId] = React.useState(null);
    const [selectedIds, setSelectedIds] = React.useState([]);
    const [isBusy, setIsBusy] = React.useState(false);
    const [syncState, setSyncState] = React.useState("offline");
    const [onlineDevices, setOnlineDevices] = React.useState([]);
    const [peerSessions, setPeerSessions] = React.useState([]);
    const [syncTasks, setSyncTasks] = React.useState([]);
    const [rtcStateByDevice, setRtcStateByDevice] = React.useState({});
    const [syncNotice, setSyncNotice] = React.useState("");
    const [authSession, setAuthSession] = React.useState(null);
    const [authDevices, setAuthDevices] = React.useState([]);
    const [authForm, setAuthForm] = React.useState({
        email: "",
        password: "",
        deviceName: ""
    });
    const [authBusy, setAuthBusy] = React.useState(false);
    const [itemDialog, setItemDialog] = React.useState({
        open: false,
        mode: "create-file",
        name: "",
        title: ""
    });
    const [currentFolderId, setCurrentFolderId] = React.useState(1);
    const [expandedFolderIds, setExpandedFolderIds] = React.useState(() => new Set([1]));
    const [leftPaneWidth, setLeftPaneWidth] = React.useState(260);
    const [rightPaneWidth, setRightPaneWidth] = React.useState(320);
    const [resizeState, setResizeState] = React.useState({ active: false, pane: null });
    const [contextMenu, setContextMenu] = React.useState({
        open: false,
        x: 0,
        y: 0,
        itemId: null
    });
    const [dragItemId, setDragItemId] = React.useState(null);
    const [dragTargetFolderId, setDragTargetFolderId] = React.useState(null);
    const [dragTargetCenterFolderId, setDragTargetCenterFolderId] = React.useState(null);
    const [isDragOverCenterList, setIsDragOverCenterList] = React.useState(false);
    const [previewState, setPreviewState] = React.useState({
        loading: false,
        kind: "none",
        text: "",
        page: 1,
        totalPages: 0,
        error: "",
        sourceName: ""
    });
    const [tablePreview, setTablePreview] = React.useState({
        headers: [],
        rows: []
    });
    const [tableSheets, setTableSheets] = React.useState({
        names: [],
        tables: [],
        activeIndex: 0
    });
    const [panelModal, setPanelModal] = React.useState({
        open: false,
        kind: "account"
    });

    const peersRef = React.useRef(new Map());
    const layoutRef = React.useRef(null);
    const previewUrlRef = React.useRef(null);
    const pdfDocRef = React.useRef(null);
    const pdfCanvasRef = React.useRef(null);
    const pdfBytesRef = React.useRef(null);
    const documentPagesRef = React.useRef([]);

    function cleanupPreviewResources() {
        if (previewUrlRef.current) {
            URL.revokeObjectURL(previewUrlRef.current);
            previewUrlRef.current = null;
        }

        if (pdfDocRef.current && typeof pdfDocRef.current.destroy === "function") {
            pdfDocRef.current.destroy();
        }

        pdfDocRef.current = null;
        pdfBytesRef.current = null;
        documentPagesRef.current = [];
        setTablePreview({ headers: [], rows: [] });
        setTableSheets({ names: [], tables: [], activeIndex: 0 });
    }

    function extractDraggedItemId(event) {
        const transfer = event?.dataTransfer;
        const custom = transfer?.getData("text/codemate-item-id");
        const plain = transfer?.getData("text/plain");
        const resolved = custom || plain || dragItemId;
        const parsed = Number(resolved);
        return Number.isFinite(parsed) ? parsed : null;
    }

    function isExternalFileDrag(event) {
        const transfer = event?.dataTransfer;
        if (!transfer) {
            return false;
        }

        if (transfer.files && transfer.files.length > 0) {
            return true;
        }

        const types = Array.from(transfer.types || []);
        return types.includes("Files");
    }

    function fileExtension(name) {
        const value = String(name || "").trim();
        const dotIndex = value.lastIndexOf(".");
        if (dotIndex < 0 || dotIndex === value.length - 1) {
            return "";
        }
        return value.slice(dotIndex + 1).toLowerCase();
    }

    function inferMimeTypeByExt(ext) {
        const lookup = {
            pdf: "application/pdf",
            png: "image/png",
            jpg: "image/jpeg",
            jpeg: "image/jpeg",
            gif: "image/gif",
            webp: "image/webp",
            bmp: "image/bmp",
            svg: "image/svg+xml",
            mp3: "audio/mpeg",
            wav: "audio/wav",
            ogg: "audio/ogg",
            m4a: "audio/mp4",
            flac: "audio/flac",
            mp4: "video/mp4",
            webm: "video/webm",
            mov: "video/quicktime",
            avi: "video/x-msvideo",
            txt: "text/plain",
            md: "text/markdown",
            json: "application/json",
            js: "text/javascript",
            ts: "text/plain",
            html: "text/html",
            css: "text/css",
            xml: "application/xml",
            doc: "application/msword",
            docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            docm: "application/vnd.ms-word.document.macroEnabled.12",
            dotx: "application/vnd.openxmlformats-officedocument.wordprocessingml.template",
            odt: "application/vnd.oasis.opendocument.text",
            ods: "application/vnd.oasis.opendocument.spreadsheet",
            odp: "application/vnd.oasis.opendocument.presentation",
            pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            rtf: "application/rtf"
        };

        return lookup[ext] || "application/octet-stream";
    }

    function decodeBase64ToBytes(base64) {
        const normalized = String(base64 || "").replace(/\s+/g, "");
        const binary = window.atob(normalized);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }

    function textToBytes(text) {
        return new TextEncoder().encode(String(text || ""));
    }

    function contentToBytes(content) {
        const value = String(content || "").trim();
        if (!value) {
            return new Uint8Array();
        }

        if (value.startsWith("data:")) {
            const commaIndex = value.indexOf(",");
            if (commaIndex < 0) {
                return new Uint8Array();
            }
            const payload = value.slice(commaIndex + 1);
            return decodeBase64ToBytes(payload);
        }

        if (/^[A-Za-z0-9+/=\r\n]+$/.test(value) && value.length > 64) {
            try {
                return decodeBase64ToBytes(value);
            } catch (_error) {
                return textToBytes(value);
            }
        }

        return textToBytes(value);
    }

    function bytesToObjectUrl(bytes, mimeType) {
        const blob = new Blob([bytes], { type: mimeType || "application/octet-stream" });
        return URL.createObjectURL(blob);
    }

    function bytesToUtf8Text(bytes) {
        try {
            return new TextDecoder("utf-8").decode(bytes);
        } catch (_error) {
            return "";
        }
    }

    function parseCsvLine(line) {
        const values = [];
        let current = "";
        let inQuotes = false;

        for (let i = 0; i < line.length; i += 1) {
            const ch = line[i];
            const next = i + 1 < line.length ? line[i + 1] : "";

            if (ch === '"') {
                if (inQuotes && next === '"') {
                    current += '"';
                    i += 1;
                    continue;
                }
                inQuotes = !inQuotes;
                continue;
            }

            if (ch === "," && !inQuotes) {
                values.push(current);
                current = "";
                continue;
            }

            current += ch;
        }

        values.push(current);
        return values;
    }

    function csvTextToTable(text) {
        const lines = String(text || "")
            .replace(/\r\n/g, "\n")
            .split("\n")
            .filter((line) => line.trim().length > 0);

        if (lines.length === 0) {
            return { headers: [], rows: [] };
        }

        const headerRow = parseCsvLine(lines[0]);
        const dataRows = lines.slice(1).map((line) => parseCsvLine(line));
        return {
            headers: headerRow,
            rows: dataRows
        };
    }

    function excelRefToColumnIndex(cellRef) {
        const letters = String(cellRef || "").replace(/[^A-Z]/gi, "").toUpperCase();
        if (!letters) {
            return 0;
        }

        let result = 0;
        for (let i = 0; i < letters.length; i += 1) {
            result = result * 26 + (letters.charCodeAt(i) - 64);
        }
        return Math.max(result - 1, 0);
    }

    async function extractXlsxTable(bytes) {
        if (!window.JSZip) {
            return { headers: [], rows: [] };
        }

        const archive = await window.JSZip.loadAsync(bytes);
        const sharedRaw = await archive.file("xl/sharedStrings.xml")?.async("string");
        const sheetRaw = await archive.file("xl/worksheets/sheet1.xml")?.async("string");

        if (!sheetRaw) {
            return { headers: [], rows: [] };
        }

        const sharedStrings = [];
        if (sharedRaw) {
            const sharedXml = new DOMParser().parseFromString(sharedRaw, "application/xml");
            const stringNodes = Array.from(sharedXml.getElementsByTagName("si"));
            for (const node of stringNodes) {
                sharedStrings.push(String(node.textContent || ""));
            }
        }

        const sheetXml = new DOMParser().parseFromString(sheetRaw, "application/xml");
        const rowNodes = Array.from(sheetXml.getElementsByTagName("row"));
        const matrix = [];

        for (const rowNode of rowNodes) {
            const cells = Array.from(rowNode.getElementsByTagName("c"));
            const rowValues = [];

            for (const cell of cells) {
                const ref = String(cell.getAttribute("r") || "");
                const type = String(cell.getAttribute("t") || "");
                const valueNode = cell.getElementsByTagName("v")[0] || cell.getElementsByTagName("t")[0];
                const rawValue = String(valueNode?.textContent || "");
                const col = excelRefToColumnIndex(ref);

                let value = rawValue;
                if (type === "s") {
                    const index = Number.parseInt(rawValue, 10);
                    value = Number.isFinite(index) ? String(sharedStrings[index] || "") : rawValue;
                }

                rowValues[col] = value;
            }

            matrix.push(rowValues.map((value) => String(value || "")));
        }

        if (matrix.length === 0) {
            return { headers: [], rows: [] };
        }

        return {
            headers: matrix[0] || [],
            rows: matrix.slice(1)
        };
    }

    function parseSheetXmlToTable(sheetRaw, sharedStrings) {
        if (!sheetRaw) {
            return { headers: [], rows: [] };
        }

        const sheetXml = new DOMParser().parseFromString(sheetRaw, "application/xml");
        const rowNodes = Array.from(sheetXml.getElementsByTagName("row"));
        const matrix = [];

        for (const rowNode of rowNodes) {
            const cells = Array.from(rowNode.getElementsByTagName("c"));
            const rowValues = [];

            for (const cell of cells) {
                const ref = String(cell.getAttribute("r") || "");
                const type = String(cell.getAttribute("t") || "");
                const valueNode = cell.getElementsByTagName("v")[0] || cell.getElementsByTagName("t")[0];
                const rawValue = String(valueNode?.textContent || "");
                const col = excelRefToColumnIndex(ref);

                let value = rawValue;
                if (type === "s") {
                    const index = Number.parseInt(rawValue, 10);
                    value = Number.isFinite(index) ? String(sharedStrings[index] || "") : rawValue;
                }

                rowValues[col] = value;
            }

            matrix.push(rowValues.map((value) => String(value || "")));
        }

        if (matrix.length === 0) {
            return { headers: [], rows: [] };
        }

        return {
            headers: matrix[0] || [],
            rows: matrix.slice(1)
        };
    }

    async function extractXlsxSheets(bytes) {
        if (!window.JSZip) {
            return { names: [], tables: [] };
        }

        const archive = await window.JSZip.loadAsync(bytes);
        const workbookRaw = await archive.file("xl/workbook.xml")?.async("string");
        const relsRaw = await archive.file("xl/_rels/workbook.xml.rels")?.async("string");
        const sharedRaw = await archive.file("xl/sharedStrings.xml")?.async("string");

        if (!workbookRaw || !relsRaw) {
            return { names: [], tables: [] };
        }

        const sharedStrings = [];
        if (sharedRaw) {
            const sharedXml = new DOMParser().parseFromString(sharedRaw, "application/xml");
            const stringNodes = Array.from(sharedXml.getElementsByTagName("si"));
            for (const node of stringNodes) {
                sharedStrings.push(String(node.textContent || ""));
            }
        }

        const relsXml = new DOMParser().parseFromString(relsRaw, "application/xml");
        const relationships = Array.from(relsXml.getElementsByTagName("Relationship"));
        const relMap = new Map();
        for (const rel of relationships) {
            const relId = String(rel.getAttribute("Id") || "");
            const target = String(rel.getAttribute("Target") || "");
            if (!relId || !target) {
                continue;
            }
            const normalized = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.?\/?/, "")}`;
            relMap.set(relId, normalized);
        }

        const workbookXml = new DOMParser().parseFromString(workbookRaw, "application/xml");
        const sheetNodes = Array.from(workbookXml.getElementsByTagName("sheet"));
        const names = [];
        const tables = [];

        for (const sheetNode of sheetNodes) {
            const name = String(sheetNode.getAttribute("name") || `Sheet ${names.length + 1}`);
            const relId = String(sheetNode.getAttribute("r:id") || sheetNode.getAttribute("id") || "");
            const targetPath = relMap.get(relId);
            if (!targetPath) {
                continue;
            }

            const sheetRaw = await archive.file(targetPath)?.async("string");
            const table = parseSheetXmlToTable(sheetRaw, sharedStrings);
            names.push(name);
            tables.push(table);
        }

        return { names, tables };
    }

    function paginateDocumentText(text, maxCharsPerPage = 3200) {
        const normalized = String(text || "").replace(/\r\n/g, "\n").trim();
        if (!normalized) {
            return [""];
        }

        const paragraphs = normalized.split(/\n{2,}/);
        const pages = [];
        let current = "";

        for (const paragraph of paragraphs) {
            const block = paragraph.trim();
            if (!block) {
                continue;
            }

            const candidate = current ? `${current}\n\n${block}` : block;
            if (candidate.length <= maxCharsPerPage) {
                current = candidate;
                continue;
            }

            if (current) {
                pages.push(current);
                current = "";
            }

            if (block.length <= maxCharsPerPage) {
                current = block;
                continue;
            }

            let offset = 0;
            while (offset < block.length) {
                const part = block.slice(offset, offset + maxCharsPerPage);
                pages.push(part);
                offset += maxCharsPerPage;
            }
        }

        if (current) {
            pages.push(current);
        }

        return pages.length > 0 ? pages : [normalized];
    }

    function setDocumentPagePreview(text, sourceName, emptyMessage) {
        const normalizedText = String(text || "").trim() || String(emptyMessage || "Документ пуст.");
        const pages = paginateDocumentText(normalizedText);
        documentPagesRef.current = pages;

        setPreviewState({
            loading: false,
            kind: "document-page",
            text: pages[0] || "",
            page: 1,
            totalPages: pages.length,
            error: "",
            sourceName
        });
    }

    async function extractZipXmlTextByCandidates(archive, candidatePaths) {
        for (const path of candidatePaths) {
            const content = await archive.file(path)?.async("string");
            if (content) {
                const xml = new DOMParser().parseFromString(content, "application/xml");
                const text = String(xml.documentElement?.textContent || "").trim();
                if (text) {
                    return text;
                }
            }
        }
        return "";
    }

    async function extractDocxText(bytes) {
        if (window.mammoth?.extractRawText) {
            const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            const result = await window.mammoth.extractRawText({ arrayBuffer });
            return String(result?.value || "").trim();
        }

        if (!window.JSZip) {
            return "Предпросмотр DOCX недоступен: не загружена библиотека mammoth/JSZip.";
        }

        const archive = await window.JSZip.loadAsync(bytes);
        const docXml = await archive.file("word/document.xml")?.async("string");
        if (!docXml) {
            return "Не удалось извлечь содержимое DOCX.";
        }

        const xml = new DOMParser().parseFromString(docXml, "application/xml");
        return String(xml.documentElement?.textContent || "").trim();
    }

    async function extractOdtText(bytes) {
        if (!window.JSZip) {
            return "Предпросмотр ODT недоступен: не загружена библиотека JSZip.";
        }

        const archive = await window.JSZip.loadAsync(bytes);
        const contentXml = await archive.file("content.xml")?.async("string");
        if (!contentXml) {
            return "Не удалось извлечь содержимое ODT.";
        }

        const xml = new DOMParser().parseFromString(contentXml, "application/xml");
        return String(xml.documentElement?.textContent || "").trim();
    }

    async function extractOdfText(bytes) {
        if (!window.JSZip) {
            return "Предпросмотр ODF недоступен: не загружена библиотека JSZip.";
        }

        const archive = await window.JSZip.loadAsync(bytes);
        const text = await extractZipXmlTextByCandidates(archive, ["content.xml"]);
        return text || "Не удалось извлечь содержимое ODF документа.";
    }

    async function extractPptxSlides(bytes) {
        if (!window.JSZip) {
            return ["Предпросмотр PPTX недоступен: не загружена библиотека JSZip."];
        }

        const archive = await window.JSZip.loadAsync(bytes);
        const names = Object.keys(archive.files)
            .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

        if (names.length === 0) {
            return ["Не удалось извлечь слайды PPTX."];
        }

        const slides = [];
        for (const name of names) {
            const raw = await archive.file(name)?.async("string");
            if (!raw) {
                continue;
            }
            const xml = new DOMParser().parseFromString(raw, "application/xml");
            const text = String(xml.documentElement?.textContent || "").trim();
            if (text) {
                slides.push(text);
            }
        }

        return slides.length > 0 ? slides : ["Не удалось извлечь текст слайдов PPTX."];
    }

    async function extractXlsxText(bytes) {
        if (!window.JSZip) {
            return "Предпросмотр XLSX недоступен: не загружена библиотека JSZip.";
        }

        const archive = await window.JSZip.loadAsync(bytes);
        const shared = await extractZipXmlTextByCandidates(archive, ["xl/sharedStrings.xml"]);
        const workbook = await extractZipXmlTextByCandidates(archive, ["xl/workbook.xml"]);
        const sheets = await extractZipXmlTextByCandidates(archive, [
            "xl/worksheets/sheet1.xml",
            "xl/worksheets/sheet2.xml",
            "xl/worksheets/sheet3.xml"
        ]);

        const merged = [workbook, shared, sheets].filter(Boolean).join("\n\n").trim();
        return merged || "Не удалось извлечь содержимое XLSX.";
    }

    function extractRtfText(rawText) {
        const input = String(rawText || "");
        if (!input) {
            return "";
        }

        return input
            .replace(/\\par[d]?/gi, "\n")
            .replace(/\\tab/gi, "    ")
            .replace(/\\'[0-9a-fA-F]{2}/g, (value) => {
                const code = Number.parseInt(value.slice(2), 16);
                return Number.isFinite(code) ? String.fromCharCode(code) : "";
            })
            .replace(/\\[a-z]+-?\d* ?/gi, "")
            .replace(/[{}]/g, "")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
    }

    async function loadPdfDocument(bytes, sourceName) {
        const pdfModuleUrl = new URL("../../../../node_modules/pdfjs-dist/build/pdf.mjs", window.location.href).href;
        const workerUrl = new URL("../../../../node_modules/pdfjs-dist/build/pdf.worker.mjs", window.location.href).href;
        const pdfjs = await import(pdfModuleUrl);
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

        const loadingTask = pdfjs.getDocument({ data: bytes });
        const doc = await loadingTask.promise;
        pdfDocRef.current = doc;
        pdfBytesRef.current = bytes;

        setPreviewState({
            loading: false,
            kind: "pdf",
            text: "",
            page: 1,
            totalPages: Number(doc.numPages || 0),
            error: "",
            sourceName
        });
    }

    function formatError(error, fallback) {
        return String(error?.message || fallback || "Operation failed");
    }

    function isAuthError(error) {
        const message = String(error?.message || "").toLowerCase();
        return /сессия истекла|войдите снова|требуется вход|invalid token|missing bearer token|unauthorized|\b401\b/.test(message);
    }

    async function forceReauth(message = "Сессия истекла. Войдите снова") {
        try {
            await window.codemate.auth.logout();
        } catch (_error) {
            // Ignore logout errors, we still switch UI to login mode.
        }

        setAuthSession({ authenticated: false });
        setAuthDevices([]);
        setAuthForm({
            email: "",
            password: "",
            deviceName: ""
        });
        setSelectedId(null);
        setSelectedIds([]);
        openFolder(1);
        setSyncNotice(message);
    }

    async function runAction(action, fallbackMessage = "Операция не выполнена") {
        try {
            const result = await action();
            return result;
        } catch (error) {
            if (isAuthError(error)) {
                await forceReauth("Сессия истекла. Войдите снова");
                return null;
            }
            setSyncNotice(`Ошибка: ${formatError(error, fallbackMessage)}`);
            return null;
        }
    }

    function isConflictCopyName(name) {
        return /\.conflict-\d+(\.|$)/.test(String(name || ""));
    }

    function extractConflictBaseName(name) {
        const value = String(name || "");
        const match = value.match(/^(.*)\.conflict-\d+(\.[^.]*)?$/);
        return match ? `${match[1] || ""}${match[2] || ""}` : null;
    }

    function countLines(value) {
        const text = String(value || "");
        if (!text) {
            return 0;
        }
        return text.split(/\r?\n/).length;
    }

    function updateAuthField(field, value) {
        setAuthForm((prev) => ({ ...prev, [field]: value }));
    }

    function openCreateDialog(type) {
        setItemDialog({
            open: true,
            mode: type === "folder" ? "create-folder" : "create-file",
            name: "",
            title: type === "folder" ? "Создать папку" : "Создать файл"
        });
    }

    function openRenameDialog() {
        if (!selected) {
            return;
        }

        setItemDialog({
            open: true,
            mode: "rename",
            name: selected.name,
            title: "Переименовать"
        });
    }

    function closeItemDialog() {
        setItemDialog((prev) => ({ ...prev, open: false }));
    }

    function closeContextMenu() {
        setContextMenu({ open: false, x: 0, y: 0, itemId: null });
    }

    function openPanelModal(kind) {
        setPanelModal({ open: true, kind: String(kind || "account") });
    }

    function closePanelModal() {
        setPanelModal({ open: false, kind: "account" });
    }

    function openContextMenu(event, itemId) {
        event.preventDefault();
        setSelectedId(itemId);

        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const menuWidth = 210;
        const menuHeight = 260;
        const x = Math.max(8, Math.min(event.clientX, viewportWidth - menuWidth - 8));
        const y = Math.max(8, Math.min(event.clientY, viewportHeight - menuHeight - 8));

        setContextMenu({
            open: true,
            x,
            y,
            itemId
        });
    }

    function getItemById(itemId) {
        return items.find((entry) => entry.id === itemId) || null;
    }

    async function runContextAction(action) {
        const item = getItemById(contextMenu.itemId);
        closeContextMenu();
        if (!item) {
            return;
        }

        if (action === "rename") {
            setSelectedId(item.id);
            setItemDialog({
                open: true,
                mode: "rename",
                name: item.name,
                title: "Переименовать"
            });
            return;
        }

        if (action === "favorite") {
            await handleToggleFavorite(item);
            return;
        }

        if (action === "move") {
            await handleMoveItem(item);
            return;
        }

        if (action === "download") {
            setSelectedId(item.id);
            downloadSelectedFile();
            return;
        }

        if (action === "restore") {
            await handleRestore(item);
            return;
        }

        if (action === "delete") {
            await handleDelete(item);
        }
    }

    function startPaneResize(pane) {
        setResizeState({ active: true, pane });
    }

    function normalizeParentId(value) {
        const asNumber = Number(value);
        return Number.isFinite(asNumber) ? asNumber : 1;
    }

    function toggleFolderExpansion(folderId) {
        const nextId = normalizeParentId(folderId);
        setExpandedFolderIds((prev) => {
            const next = new Set(prev);
            if (next.has(nextId)) {
                next.delete(nextId);
            } else {
                next.add(nextId);
            }
            return next;
        });
    }

    function openFolder(folderId) {
        const nextId = normalizeParentId(folderId);
        setCurrentFolderId(nextId);
        setExpandedFolderIds((prev) => {
            const next = new Set(prev);
            next.add(1);

            let cursorId = nextId;
            const visited = new Set();
            while (cursorId !== 1 && !visited.has(cursorId)) {
                visited.add(cursorId);
                next.add(cursorId);
                const cursor = fileMap.get(cursorId);
                if (!cursor || cursor.type !== "folder") {
                    break;
                }
                cursorId = normalizeParentId(cursor.parentId);
            }

            return next;
        });
    }

    function validateAuthForm() {
        const email = String(authForm.email || "").trim().toLowerCase();
        const password = String(authForm.password || "");

        if (!email || !email.includes("@")) {
            return { ok: false, message: "Укажите корректный email" };
        }

        if (!password || password.length < 6) {
            return { ok: false, message: "Пароль должен быть не короче 6 символов" };
        }

        return {
            ok: true,
            payload: {
                email,
                password,
                deviceName: String(authForm.deviceName || "").trim()
            }
        };
    }

    function setRtcState(deviceId, state) {
        setRtcStateByDevice((prev) => ({ ...prev, [deviceId]: state }));
    }

    function getPeer(deviceId) {
        return peersRef.current.get(deviceId) || null;
    }

    function upsertPeer(deviceId) {
        const existing = getPeer(deviceId);
        if (existing) {
            return existing;
        }

        const rtc = new RTCPeerConnection({
            iceServers: [
                { urls: "stun:stun.l.google.com:19302" },
                { urls: "stun:stun1.l.google.com:19302" }
            ]
        });

        const entry = {
            deviceId,
            rtc,
            channel: null
        };

        rtc.onicecandidate = (event) => {
            if (event.candidate) {
                window.codemate.signaling.ice({
                    targetDeviceId: deviceId,
                    candidate: event.candidate.toJSON()
                });
            }
        };

        rtc.onconnectionstatechange = () => {
            setRtcState(deviceId, rtc.connectionState || "unknown");
        };

        rtc.ondatachannel = (event) => {
            const incomingChannel = event.channel;
            entry.channel = incomingChannel;
            wireChannel(deviceId, incomingChannel);
        };

        peersRef.current.set(deviceId, entry);
        setRtcState(deviceId, rtc.connectionState || "new");
        return entry;
    }

    function wireChannel(deviceId, channel) {
        channel.onopen = () => {
            setRtcState(deviceId, "data-open");
        };

        channel.onclose = () => {
            setRtcState(deviceId, "data-closed");
        };

        channel.onerror = () => {
            setRtcState(deviceId, "data-error");
        };

        channel.onmessage = async (event) => {
            let payload = null;
            try {
                payload = JSON.parse(event.data);
            } catch (_error) {
                return;
            }

            if (payload?.type === "encrypted-sync-task" && payload?.packet) {
                let applied = null;
                let applyErrorMessage = null;

                try {
                    applied = await window.codemate.sync.applyPacket({
                        packet: payload.packet
                    });
                } catch (error) {
                    applyErrorMessage = String(error?.message || "Failed to apply encrypted packet");
                    applied = { ok: false };
                }

                if (applied?.mode === "conflict-copy") {
                    const conflictName = applied?.conflictName ? `: ${applied.conflictName}` : "";
                    setSyncNotice(`Создана conflict-копия${conflictName}`);
                } else if (!applied?.ok) {
                    setSyncNotice(applyErrorMessage || "Не удалось применить sync-пакет");
                }

                channel.send(
                    JSON.stringify({
                        type: "sync-ack",
                        taskId: payload.taskId,
                        ok: Boolean(applied?.ok),
                        errorMessage: applyErrorMessage || null
                    })
                );

                await refresh();
                return;
            }

            if (payload?.type === "sync-ack" && Number.isFinite(Number(payload.taskId))) {
                await window.codemate.sync.setStatus({
                    id: Number(payload.taskId),
                    status: payload.ok ? "completed" : "failed",
                    errorMessage: payload.ok ? null : payload?.errorMessage || "Peer returned negative ack"
                });
                await refresh();
            }
        };
    }

    async function ensureDataChannel(deviceId) {
        const peer = upsertPeer(deviceId);
        if (!peer.channel) {
            peer.channel = peer.rtc.createDataChannel("codemate-sync");
            wireChannel(deviceId, peer.channel);
        }
        return peer;
    }

    async function startOffer(deviceId) {
        if (typeof RTCPeerConnection === "undefined") {
            window.alert("WebRTC is not available in this environment");
            return;
        }

        await runAction(async () => {
            const peer = await ensureDataChannel(deviceId);
            const offer = await peer.rtc.createOffer();
            await peer.rtc.setLocalDescription(offer);

            await window.codemate.signaling.offer({
                targetDeviceId: deviceId,
                sdp: peer.rtc.localDescription
            });

            setRtcState(deviceId, "offer-local-set");
        }, "не удалось отправить offer");
    }

    async function sendSyncPing(deviceId) {
        const peer = getPeer(deviceId);
        if (!peer?.channel || peer.channel.readyState !== "open") {
            return;
        }

        const latestTask = syncTasks.find((task) => task.status === "pending");
        if (!latestTask) {
            return;
        }

        await runAction(async () => {
            const packet = await window.codemate.sync.preparePacket({ taskId: latestTask.id });

            peer.channel.send(
                JSON.stringify({
                    type: "encrypted-sync-task",
                    taskId: latestTask.id,
                    packet
                })
            );

            await window.codemate.sync.setStatus({ id: latestTask.id, status: "syncing" });
            await refresh();
        }, "не удалось отправить sync-пакет");
    }

    const selected = React.useMemo(
        () => items.find((item) => item.id === selectedId) || null,
        [items, selectedId]
    );

    const selectedConflictInfo = React.useMemo(() => {
        if (!selected || selected.type !== "file" || !isConflictCopyName(selected.name)) {
            return null;
        }

        const baseName = extractConflictBaseName(selected.name);
        if (!baseName) {
            return { baseName: null, original: null };
        }

        const candidates = items.filter(
            (item) =>
                item.id !== selected.id &&
                item.type === "file" &&
                !item.isDeleted &&
                !isConflictCopyName(item.name) &&
                normalizeParentId(item.parentId) === normalizeParentId(selected.parentId) &&
                String(item.name || "") === baseName
        );

        candidates.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
        const original = candidates[0] || null;

        return { baseName, original };
    }, [items, selected]);

    const fileMap = React.useMemo(() => {
        const map = new Map();
        for (const item of items) {
            map.set(item.id, item);
        }
        return map;
    }, [items]);

    const folderItems = React.useMemo(
        () => items.filter((item) => item.type === "folder"),
        [items]
    );

    const childMap = React.useMemo(() => {
        const map = new Map();
        for (const item of items) {
            const parentKey = normalizeParentId(item.parentId);
            if (!map.has(parentKey)) {
                map.set(parentKey, []);
            }
            map.get(parentKey).push(item);
        }

        for (const group of map.values()) {
            group.sort((a, b) => {
                if (a.type !== b.type) {
                    return a.type === "folder" ? -1 : 1;
                }
                return String(a.name || "").localeCompare(String(b.name || ""));
            });
        }

        return map;
    }, [items]);

    const isGlobalSearchMode = String(search || "").trim().length > 0;

    const visibleItems = React.useMemo(() => {
        if (isGlobalSearchMode) {
            return items;
        }

        return childMap.get(normalizeParentId(currentFolderId)) || [];
    }, [childMap, currentFolderId, isGlobalSearchMode, items]);

    const folderPath = React.useMemo(() => {
        const path = [{ id: 1, name: authSession?.deviceName || "This device" }];
        const targetId = normalizeParentId(currentFolderId);
        if (targetId === 1) {
            return path;
        }

        const visited = new Set([1]);
        const chain = [];
        let cursor = fileMap.get(targetId);
        while (cursor && !visited.has(cursor.id)) {
            visited.add(cursor.id);
            chain.push({ id: cursor.id, name: cursor.name || "Folder" });
            const nextParentId = normalizeParentId(cursor.parentId);
            if (nextParentId === 1) {
                break;
            }
            cursor = fileMap.get(nextParentId);
        }

        chain.reverse();
        return path.concat(chain);
    }, [authSession?.deviceName, currentFolderId, fileMap]);

    const destinationFolders = React.useMemo(() => {
        const rootLabel = authSession?.deviceName || "This device";
        const destinations = [{ id: 1, label: `${rootLabel} /` }];

        for (const folder of folderItems) {
            const parts = [folder.name || `folder-${folder.id}`];
            let parentId = normalizeParentId(folder.parentId);
            const visited = new Set([folder.id]);

            while (parentId !== 1 && !visited.has(parentId)) {
                visited.add(parentId);
                const parent = fileMap.get(parentId);
                if (!parent || parent.type !== "folder") {
                    break;
                }
                parts.unshift(parent.name || `folder-${parent.id}`);
                parentId = normalizeParentId(parent.parentId);
            }

            destinations.push({
                id: folder.id,
                label: `${rootLabel} / ${parts.join(" / ")}`
            });
        }

        return destinations;
    }, [authSession?.deviceName, fileMap, folderItems]);

    const refresh = React.useCallback(async () => {
        setIsBusy(true);
        try {
            const effectiveView = String(search || "").trim() ? "all" : view;
            const [nextItems, nextTasks] = await Promise.all([
                window.codemate.files.list({ view: effectiveView, search }),
                window.codemate.sync.list()
            ]);
            setItems(nextItems);
            setSyncTasks(nextTasks);

            setSelectedId((prevSelected) => {
                if (nextItems.length === 0) {
                    return null;
                }

                if (!nextItems.some((item) => item.id === prevSelected)) {
                    return nextItems[0].id;
                }

                return prevSelected;
            });

            setCurrentFolderId((prevFolderId) => {
                const nextFolderId = normalizeParentId(prevFolderId);
                if (nextFolderId === 1) {
                    return 1;
                }
                const exists = nextItems.some(
                    (item) => item.id === nextFolderId && item.type === "folder"
                );
                return exists ? nextFolderId : 1;
            });

            setSelectedIds((prev) => prev.filter((id) => nextItems.some((item) => item.id === id)));
            setSyncNotice("");
        } catch (error) {
            setSyncNotice(`Ошибка загрузки: ${formatError(error, "не удалось обновить данные")}`);
        } finally {
            setIsBusy(false);
        }
    }, [view, search]);

    React.useEffect(() => {
        refresh();
    }, [refresh]);

    React.useEffect(() => {
        const timer = setTimeout(() => {
            setSearch(searchDraft);
        }, 180);

        return () => clearTimeout(timer);
    }, [searchDraft]);

    React.useEffect(() => {
        if (!resizeState.active) {
            return;
        }

        const onMove = (event) => {
            const layoutEl = layoutRef.current;
            if (!layoutEl) {
                return;
            }

            const rect = layoutEl.getBoundingClientRect();
            const minLeft = 180;
            const maxLeft = Math.max(minLeft, rect.width - rightPaneWidth - 260);
            const minRight = 260;
            const maxRight = Math.max(minRight, rect.width - leftPaneWidth - 260);

            if (resizeState.pane === "left") {
                const nextLeft = Math.min(maxLeft, Math.max(minLeft, event.clientX - rect.left));
                setLeftPaneWidth(nextLeft);
                return;
            }

            if (resizeState.pane === "right") {
                const distanceFromRight = rect.right - event.clientX;
                const nextRight = Math.min(maxRight, Math.max(minRight, distanceFromRight));
                setRightPaneWidth(nextRight);
            }
        };

        const onUp = () => {
            setResizeState({ active: false, pane: null });
        };

        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        return () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
        };
    }, [resizeState, leftPaneWidth, rightPaneWidth]);

    React.useEffect(() => {
        const onClose = () => closeContextMenu();
        window.addEventListener("click", onClose);
        window.addEventListener("blur", onClose);
        return () => {
            window.removeEventListener("click", onClose);
            window.removeEventListener("blur", onClose);
        };
    }, []);

    React.useEffect(() => {
        const onWindowDragOver = (event) => {
            if (!isExternalFileDrag(event)) {
                return;
            }
            event.preventDefault();
            if (event.dataTransfer) {
                event.dataTransfer.dropEffect = "copy";
            }
        };

        const onWindowDrop = (event) => {
            if (!isExternalFileDrag(event)) {
                return;
            }

            if (event.defaultPrevented) {
                return;
            }

            event.preventDefault();
            runAction(
                () => importExternalDropFiles(event.dataTransfer?.files || [], currentFolderId),
                "не удалось импортировать файлы"
            );
        };

        window.addEventListener("dragover", onWindowDragOver);
        window.addEventListener("drop", onWindowDrop);

        return () => {
            window.removeEventListener("dragover", onWindowDragOver);
            window.removeEventListener("drop", onWindowDrop);
        };
    }, [currentFolderId]);

    React.useEffect(() => {
        cleanupPreviewResources();
        setPreviewState({
            loading: false,
            kind: "none",
            text: "",
            page: 1,
            totalPages: 0,
            error: "",
            sourceName: ""
        });
    }, [selectedId]);

    React.useEffect(() => {
        if (!selected || selected.type !== "file" || selected.isDeleted) {
            return;
        }

        openFilePreview();
    }, [selected?.id]);

    React.useEffect(() => {
        if (previewState.kind !== "pdf") {
            return;
        }

        const canvas = pdfCanvasRef.current;
        const doc = pdfDocRef.current;
        if (!canvas || !doc) {
            return;
        }

        let cancelled = false;

        async function renderPdfPage() {
            try {
                const page = await doc.getPage(previewState.page);
                const viewport = page.getViewport({ scale: 1.2 });
                const context = canvas.getContext("2d", { alpha: false });
                canvas.width = Math.floor(viewport.width);
                canvas.height = Math.floor(viewport.height);
                await page.render({ canvasContext: context, viewport }).promise;
            } catch (error) {
                if (!cancelled) {
                    setPreviewState((prev) => ({
                        ...prev,
                        error: String(error?.message || "Не удалось отрисовать страницу PDF")
                    }));
                }
            }
        }

        renderPdfPage();

        return () => {
            cancelled = true;
        };
    }, [previewState.kind, previewState.page]);

    React.useEffect(() => {
        if (previewState.kind !== "document-page") {
            return;
        }

        const pages = documentPagesRef.current;
        if (!Array.isArray(pages) || pages.length === 0) {
            return;
        }

        const pageIndex = Math.min(Math.max(previewState.page - 1, 0), pages.length - 1);
        const pageText = pages[pageIndex] || "";

        setPreviewState((prev) => {
            if (prev.kind !== "document-page") {
                return prev;
            }
            if (prev.page === pageIndex + 1 && prev.text === pageText && prev.totalPages === pages.length) {
                return prev;
            }
            return {
                ...prev,
                page: pageIndex + 1,
                totalPages: pages.length,
                text: pageText
            };
        });
    }, [previewState.kind, previewState.page]);

    React.useEffect(() => {
        return () => {
            cleanupPreviewResources();
        };
    }, []);

    React.useEffect(() => {
        runAction(async () => {
            const session = await window.codemate.auth.session();
            setAuthSession(session);

            if (session?.authenticated) {
                const devices = await window.codemate.auth.devices();
                setAuthDevices(Array.isArray(devices) ? devices : []);
            } else {
                setAuthDevices([]);
            }
        }, "не удалось загрузить сессию");
    }, []);

    React.useEffect(() => {
        let dispose = () => { };
        let disposeMessage = () => { };

        window.codemate.signaling.getState().then((state) => {
            setSyncState(state.syncState || "offline");
            setOnlineDevices(Array.isArray(state.onlineDevices) ? state.onlineDevices : []);
            setPeerSessions(Array.isArray(state.peerSessions) ? state.peerSessions : []);
        });

        dispose = window.codemate.signaling.onUpdate((state) => {
            setSyncState(state.syncState || "offline");
            setOnlineDevices(Array.isArray(state.onlineDevices) ? state.onlineDevices : []);
            setPeerSessions(Array.isArray(state.peerSessions) ? state.peerSessions : []);
        });

        disposeMessage = window.codemate.signaling.onMessage(async (message) => {
            const fromDeviceId = message?.fromDeviceId;
            if (!fromDeviceId) {
                return;
            }

            const peer = upsertPeer(fromDeviceId);

            if (message.type === "offer" && message.sdp) {
                await peer.rtc.setRemoteDescription(new RTCSessionDescription(message.sdp));
                const answer = await peer.rtc.createAnswer();
                await peer.rtc.setLocalDescription(answer);

                await window.codemate.signaling.answer({
                    targetDeviceId: fromDeviceId,
                    sdp: peer.rtc.localDescription
                });

                setRtcState(fromDeviceId, "answer-local-set");
                return;
            }

            if (message.type === "answer" && message.sdp) {
                await peer.rtc.setRemoteDescription(new RTCSessionDescription(message.sdp));
                setRtcState(fromDeviceId, "connected");
                return;
            }

            if (message.type === "ice-candidate" && message.candidate) {
                try {
                    await peer.rtc.addIceCandidate(new RTCIceCandidate(message.candidate));
                } catch (_error) {
                    setRtcState(fromDeviceId, "ice-error");
                }
            }
        });

        return () => {
            dispose();
            disposeMessage();

            for (const peer of peersRef.current.values()) {
                if (peer.channel) {
                    peer.channel.close();
                }
                peer.rtc.close();
            }
            peersRef.current.clear();
        };
    }, []);

    async function handleSubmitItemDialog() {
        const name = String(itemDialog.name || "").trim();
        if (!name) {
            setSyncNotice("Введите имя элемента");
            return;
        }

        await runAction(async () => {
            if (itemDialog.mode === "rename") {
                if (!selected) {
                    return;
                }
                await window.codemate.files.rename({ id: selected.id, name });
            } else {
                const type = itemDialog.mode === "create-folder" ? "folder" : "file";
                await window.codemate.files.create({ type, name, parentId: currentFolderId, content: "" });
            }

            closeItemDialog();
            await refresh();
        }, "не удалось выполнить операцию с элементом");
    }

    async function handleMoveItem(item) {
        if (!item) {
            return;
        }

        const availableFolders = destinationFolders.filter((folder) => canMoveItemToFolder(item.id, folder.id));
        if (availableFolders.length === 0) {
            setSyncNotice("Нет доступных папок для перемещения элемента");
            return;
        }

        const defaultIndex = Math.max(
            0,
            availableFolders.findIndex((folder) => folder.id === normalizeParentId(item.parentId))
        );
        const optionsText = availableFolders
            .map((folder, index) => `${index + 1}. ${folder.label}`)
            .join("\n");

        const rawChoice = window.prompt(
            `Куда переместить \"${item.name}\"?\nВведите номер папки:\n\n${optionsText}`,
            String(defaultIndex + 1)
        );

        if (rawChoice == null) {
            return;
        }

        const choiceIndex = Number(rawChoice) - 1;
        if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= availableFolders.length) {
            setSyncNotice("Некорректный номер папки для перемещения");
            return;
        }

        const targetFolderId = availableFolders[choiceIndex].id;

        await runAction(async () => {
            await window.codemate.files.move({ id: item.id, parentId: targetFolderId });

            setCurrentFolderId((prev) => {
                if (prev === item.id && prev !== targetFolderId) {
                    return targetFolderId;
                }
                return prev;
            });

            setSelectedIds([item.id]);
            setSelectedId(item.id);
            await refresh();
        }, "не удалось переместить элемент");
    }

    function toggleItemSelection(itemId) {
        setSelectedIds((prev) => {
            if (prev.includes(itemId)) {
                return prev.filter((id) => id !== itemId);
            }
            return prev.concat(itemId);
        });
    }

    function selectOnly(itemId) {
        setSelectedId(itemId);
        setSelectedIds([itemId]);
    }

    function clearSelection() {
        setSelectedIds([]);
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

            const children = childMap.get(current) || [];
            for (const child of children) {
                if (child.type === "folder") {
                    stack.push(child.id);
                }
            }
        }

        return descendants;
    }

    function canMoveItemToFolder(itemId, folderId) {
        const item = fileMap.get(itemId);
        const targetFolderId = normalizeParentId(folderId);
        if (!item) {
            return false;
        }

        if (item.id === targetFolderId) {
            return false;
        }

        if (normalizeParentId(item.parentId) === targetFolderId) {
            return false;
        }

        if (item.type === "folder") {
            const descendants = collectDescendantFolderIds(item.id);
            if (descendants.has(targetFolderId)) {
                return false;
            }
        }

        return true;
    }

    async function dropItemToFolder(itemId, folderId) {
        const targetFolderId = normalizeParentId(folderId);
        if (!canMoveItemToFolder(itemId, targetFolderId)) {
            setDragItemId(null);
            setDragTargetFolderId(null);
            setDragTargetCenterFolderId(null);
            setIsDragOverCenterList(false);
            return;
        }

        await runAction(async () => {
            await window.codemate.files.move({ id: itemId, parentId: targetFolderId });
            setSelectedId(itemId);
            await refresh();
        }, "не удалось переместить через drag-and-drop");

        setDragItemId(null);
        setDragTargetFolderId(null);
        setDragTargetCenterFolderId(null);
        setIsDragOverCenterList(false);
    }

    function readDroppedFileAsContent(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error(`Не удалось прочитать файл ${file.name}`));
            reader.onload = () => resolve(String(reader.result || ""));

            const type = String(file.type || "").toLowerCase();
            if (type.startsWith("text/") || ["application/json", "application/xml"].includes(type)) {
                reader.readAsText(file);
                return;
            }

            const ext = fileExtension(file.name);
            const textLikeExt = ["txt", "md", "json", "js", "ts", "html", "css", "xml", "csv", "log", "rtf"];
            if (textLikeExt.includes(ext)) {
                reader.readAsText(file);
                return;
            }

            reader.readAsDataURL(file);
        });
    }

    async function importExternalDropFiles(fileList, parentId) {
        const files = Array.from(fileList || []).filter((file) => file && !file.name.endsWith("/"));
        if (files.length === 0) {
            return 0;
        }

        let imported = 0;
        for (const file of files) {
            const content = await readDroppedFileAsContent(file);
            await window.codemate.files.create({
                type: "file",
                name: file.name,
                parentId: normalizeParentId(parentId),
                content
            });
            imported += 1;
        }

        await refresh();
        if (imported > 0) {
            setSyncNotice(`Импортировано через drag-and-drop: ${imported}`);
        }
        return imported;
    }

    async function handleToggleFavorite(item) {
        await runAction(async () => {
            await window.codemate.files.favorite({ id: item.id, isFavorite: !item.isFavorite });
            await refresh();
        }, "не удалось изменить избранное");
    }

    async function handleDelete(item) {
        await runAction(async () => {
            if (item.isDeleted) {
                const ok = window.confirm("Удалить навсегда?");
                if (!ok) return;
                await window.codemate.files.remove(item.id);
            } else {
                await window.codemate.files.trash(item.id);
            }
            await refresh();
        }, "не удалось удалить элемент");
    }

    async function handleRestore(item) {
        await runAction(async () => {
            await window.codemate.files.restore(item.id);
            await refresh();
        }, "не удалось восстановить элемент");
    }

    async function handleEmptyTrash() {
        const confirmed = window.confirm("Удалить все элементы из корзины безвозвратно?");
        if (!confirmed) {
            return;
        }

        await runAction(async () => {
            const result = await window.codemate.files.emptyTrash();
            await refresh();
            setSyncNotice(`Корзина очищена: ${Number(result?.removedCount || 0)}`);
        }, "не удалось очистить корзину");
    }

    async function handleProcessQueue() {
        await runAction(async () => {
            const pending = syncTasks.filter((task) => task.status === "pending");
            for (const task of pending) {
                await window.codemate.sync.setStatus({ id: task.id, status: "syncing" });
                await window.codemate.sync.setStatus({ id: task.id, status: "completed" });
            }
            await refresh();
        }, "не удалось обработать очередь");
    }

    async function retryTask(taskId) {
        await runAction(async () => {
            await window.codemate.sync.setStatus({ id: taskId, status: "pending", errorMessage: null });
            await refresh();
        }, "не удалось повторить задачу");
    }

    async function retryFailedTasks() {
        await runAction(async () => {
            const failed = syncTasks.filter((task) => task.status === "failed");
            for (const task of failed) {
                await window.codemate.sync.setStatus({ id: task.id, status: "pending", errorMessage: null });
            }
            await refresh();
        }, "не удалось повторить failed-задачи");
    }

    async function resolveSelectedConflict(strategy) {
        if (!selected) {
            return;
        }

        await runAction(async () => {
            const result = await window.codemate.files.resolveConflict({
                id: selected.id,
                strategy
            });

            if (result?.mode === "promoted") {
                setSyncNotice(`Конфликт разрешен: версия применена в ${result.baseName}`);
            } else if (result?.mode === "discarded") {
                setSyncNotice(`Конфликтная копия удалена: ${result.baseName}`);
            }

            await refresh();
        }, "не удалось разрешить конфликт");
    }

    async function openFilePreview() {
        if (!selected || selected.type !== "file") {
            setSyncNotice("Выберите файл для предпросмотра");
            return;
        }

        cleanupPreviewResources();
        const ext = fileExtension(selected.name);
        const mimeType = inferMimeTypeByExt(ext);
        const sourceName = String(selected.name || "");

        setPreviewState({
            loading: true,
            kind: "none",
            text: "",
            page: 1,
            totalPages: 0,
            error: "",
            sourceName
        });

        try {
            const bytes = contentToBytes(selected.content);

            if (["txt", "md", "json", "js", "ts", "html", "css", "xml", "csv", "log"].includes(ext)) {
                if (ext === "csv") {
                    const parsed = csvTextToTable(String(selected.content || ""));
                    if (parsed.headers.length > 0 || parsed.rows.length > 0) {
                        setTablePreview(parsed);
                        setPreviewState({
                            loading: false,
                            kind: "table",
                            text: "",
                            page: 1,
                            totalPages: 1,
                            error: "",
                            sourceName
                        });
                        return;
                    }
                }

                setPreviewState({
                    loading: false,
                    kind: "text-editor",
                    text: String(selected.content || ""),
                    page: 1,
                    totalPages: 1,
                    error: "",
                    sourceName
                });
                return;
            }

            if (ext === "pdf") {
                await loadPdfDocument(bytes, sourceName);
                return;
            }

            if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"].includes(ext)) {
                previewUrlRef.current = bytesToObjectUrl(bytes, mimeType);
                setPreviewState({
                    loading: false,
                    kind: "image",
                    text: previewUrlRef.current,
                    page: 1,
                    totalPages: 1,
                    error: "",
                    sourceName
                });
                return;
            }

            if (["mp3", "wav", "ogg", "m4a", "flac"].includes(ext)) {
                previewUrlRef.current = bytesToObjectUrl(bytes, mimeType);
                setPreviewState({
                    loading: false,
                    kind: "audio",
                    text: previewUrlRef.current,
                    page: 1,
                    totalPages: 1,
                    error: "",
                    sourceName
                });
                return;
            }

            if (["mp4", "webm", "mov", "avi"].includes(ext)) {
                previewUrlRef.current = bytesToObjectUrl(bytes, mimeType);
                setPreviewState({
                    loading: false,
                    kind: "video",
                    text: previewUrlRef.current,
                    page: 1,
                    totalPages: 1,
                    error: "",
                    sourceName
                });
                return;
            }

            if (["docx", "docm", "dotx"].includes(ext)) {
                const docxText = await extractDocxText(bytes);
                setDocumentPagePreview(docxText, sourceName, "Документ DOCX пуст или не содержит извлекаемого текста.");
                return;
            }

            if (["odt", "ods", "odp"].includes(ext)) {
                const odfText = await extractOdfText(bytes);
                setDocumentPagePreview(odfText, sourceName, "ODF документ пуст или не содержит извлекаемого текста.");
                return;
            }

            if (ext === "pptx") {
                const slides = await extractPptxSlides(bytes);
                setDocumentPagePreview(slides.join("\n\n"), sourceName, "PPTX файл пуст или не содержит извлекаемого текста.");
                documentPagesRef.current = slides;
                setPreviewState((prev) => ({
                    ...prev,
                    kind: "document-page",
                    page: 1,
                    totalPages: slides.length,
                    text: slides[0] || ""
                }));
                return;
            }

            if (ext === "xlsx") {
                const xlsxText = await extractXlsxText(bytes);
                const sheets = await extractXlsxSheets(bytes);
                const firstSheet = sheets.tables[0] || { headers: [], rows: [] };
                if (sheets.tables.length > 0 && (firstSheet.headers.length > 0 || firstSheet.rows.length > 0)) {
                    setTableSheets({
                        names: sheets.names,
                        tables: sheets.tables,
                        activeIndex: 0
                    });
                    setTablePreview(firstSheet);
                    setPreviewState({
                        loading: false,
                        kind: "table",
                        text: "",
                        page: 1,
                        totalPages: 1,
                        error: "",
                        sourceName
                    });
                    return;
                }

                setDocumentPagePreview(xlsxText, sourceName, "XLSX файл пуст или не содержит извлекаемого текста.");
                return;
            }

            if (ext === "rtf") {
                const rawText = bytesToUtf8Text(bytes);
                const rtfText = extractRtfText(rawText);
                setDocumentPagePreview(rtfText, sourceName, "RTF файл пуст или не содержит извлекаемого текста.");
                return;
            }

            if (ext === "doc") {
                setPreviewState({
                    loading: false,
                    kind: "unsupported",
                    text: "Формат DOC (legacy binary) не поддерживает надежный inline-парсинг. Откройте файл во внешнем редакторе или конвертируйте в DOCX.",
                    page: 1,
                    totalPages: 1,
                    error: "",
                    sourceName
                });
                return;
            }

            setPreviewState({
                loading: false,
                kind: "text-editor",
                text: String(selected.content || ""),
                page: 1,
                totalPages: 1,
                error: "",
                sourceName
            });
        } catch (error) {
            setPreviewState({
                loading: false,
                kind: "unsupported",
                text: "",
                page: 1,
                totalPages: 0,
                error: String(error?.message || "Не удалось подготовить предпросмотр файла"),
                sourceName
            });
        }
    }

    function changePreviewPage(delta) {
        setPreviewState((prev) => {
            if (prev.kind !== "pdf" && prev.kind !== "document-page") {
                return prev;
            }
            const nextPage = Math.min(Math.max(prev.page + delta, 1), Math.max(prev.totalPages, 1));
            return { ...prev, page: nextPage };
        });
    }

    function selectTableSheet(nextIndex) {
        const index = Number(nextIndex);
        if (!Number.isFinite(index)) {
            return;
        }

        const tables = tableSheets.tables || [];
        if (index < 0 || index >= tables.length) {
            return;
        }

        setTableSheets((prev) => ({ ...prev, activeIndex: index }));
        setTablePreview(tables[index] || { headers: [], rows: [] });
    }

    function downloadSelectedFile() {
        if (!selected || selected.type !== "file") {
            return;
        }

        runAction(async () => {
            const result = await window.codemate.files.download({ id: selected.id });
            if (result?.ok) {
                setSyncNotice(`Файл сохранен: ${result.filePath || selected.name}`);
            }
        }, "не удалось сохранить файл");
    }

    async function refreshAuthState() {
        await runAction(async () => {
            const session = await window.codemate.auth.session();
            setAuthSession(session);

            if (session?.authenticated) {
                const devices = await window.codemate.auth.devices();
                setAuthDevices(Array.isArray(devices) ? devices : []);
            } else {
                setAuthDevices([]);
            }
        }, "не удалось обновить auth-состояние");
    }

    async function handleLogin() {
        const validated = validateAuthForm();
        if (!validated.ok) {
            setSyncNotice(validated.message);
            return;
        }

        setAuthBusy(true);
        await runAction(async () => {
            await window.codemate.auth.login(validated.payload);
            await refreshAuthState();
            setAuthForm({
                email: "",
                password: "",
                deviceName: ""
            });
            await handleCloudSync(false);
            openFolder(1);
            setSelectedId(null);
            setSelectedIds([]);
            await refresh();
            setSyncNotice("Вход выполнен");
        }, "не удалось выполнить вход");
        setAuthBusy(false);
    }

    async function handleRegister() {
        const validated = validateAuthForm();
        if (!validated.ok) {
            setSyncNotice(validated.message);
            return;
        }

        setAuthBusy(true);
        await runAction(async () => {
            await window.codemate.auth.register(validated.payload);
            await refreshAuthState();
            setAuthForm({
                email: "",
                password: "",
                deviceName: ""
            });
            await handleCloudSync(false);
            openFolder(1);
            setSelectedId(null);
            setSelectedIds([]);
            await refresh();
            setSyncNotice("Регистрация и вход выполнены");
        }, "не удалось зарегистрироваться");
        setAuthBusy(false);
    }

    async function handleLogout() {
        if (authBusy) {
            return;
        }
        await runAction(async () => {
            await window.codemate.auth.logout();
            await refreshAuthState();
            setAuthForm({
                email: "",
                password: "",
                deviceName: ""
            });
            openFolder(1);
            setSelectedId(null);
            setSelectedIds([]);
            await refresh();
            setSyncNotice("Вы вышли из аккаунта");
        }, "не удалось выйти");
    }

    async function handleReloadDevices() {
        await runAction(async () => {
            const devices = await window.codemate.auth.devices();
            setAuthDevices(Array.isArray(devices) ? devices : []);
        }, "не удалось получить список устройств");
    }

    async function handleFindDevices() {
        await runAction(async () => {
            await window.codemate.signaling.find();
            setSyncNotice("Поиск устройств запущен");
        }, "не удалось выполнить поиск устройств");
    }

    async function handleRevokeDevice(deviceId) {
        if (!deviceId) {
            return;
        }

        const confirmed = window.confirm(`Отозвать устройство ${deviceId}?`);
        if (!confirmed) {
            return;
        }

        await runAction(async () => {
            await window.codemate.auth.revokeDevice({ deviceId });
            await handleReloadDevices();
            setSyncNotice(`Устройство отозвано: ${deviceId}`);
        }, "не удалось отозвать устройство");
    }

    async function handleCloudSync(notifyWhenEmpty = true) {
        await runAction(async () => {
            const result = await window.codemate.cloud.syncFiles();
            if (result?.empty) {
                if (notifyWhenEmpty) {
                    setSyncNotice("Облачный снимок пока пуст");
                }
                return;
            }

            await refresh();
            setSyncNotice(`Синхронизировано изменений: ${Number(result?.changedCount || 0)}`);
        }, "не удалось выполнить синхронизацию");
    }

    function sessionForDevice(deviceId) {
        return peerSessions.find((session) => session.deviceId === deviceId) || null;
    }

    const sectionItems = [
        { key: "active", label: "Все файлы" },
        { key: "recent", label: "Недавние" },
        { key: "favorites", label: "Избранное" },
        { key: "trash", label: "Корзина" }
    ];

    const conflictFilesCount = items.filter(
        (item) => item.type === "file" && isConflictCopyName(item.name)
    ).length;

    const failedTasksCount = syncTasks.filter((task) => task.status === "failed").length;
    const pendingTasksCount = syncTasks.filter((task) => task.status === "pending").length;
    const recentLogRows = React.useMemo(() => {
        const syncRows = syncTasks.slice(0, 16).map((task) => ({
            id: `sync-${task.id}`,
            title: `Task #${task.id}: ${task.action}`,
            detail: `${task.status}${task.errorMessage ? ` - ${task.errorMessage}` : ""}`,
            when: task.updatedAt || task.createdAt || ""
        }));

        const peerRows = peerSessions.slice(0, 10).map((session) => ({
            id: `peer-${session.deviceId}-${session.lastSeenAt || "na"}`,
            title: `Peer ${session.deviceId}`,
            detail: `${session.state || "unknown"} / ${session.lastEvent || "event"}`,
            when: session.lastSeenAt || ""
        }));

        const merged = syncRows.concat(peerRows);
        merged.sort((a, b) => String(b.when || "").localeCompare(String(a.when || "")));
        return merged.slice(0, 20);
    }, [syncTasks, peerSessions]);

    function formatDate(value) {
        if (!value) {
            return "-";
        }

        const asDate = new Date(String(value).includes("T") ? value : String(value).replace(" ", "T") + "Z");
        if (Number.isNaN(asDate.getTime())) {
            return "-";
        }

        return asDate.toLocaleString();
    }

    function renderFolderTree(parentId = 1, prefix = "") {
        const children = (childMap.get(parentId) || []).filter((item) => item.type === "folder");
        if (children.length === 0) {
            return null;
        }

        return React.createElement(
            "div",
            { className: "tree-branch" },
            children.map((folder, index) => {
                const isLast = index === children.length - 1;
                const branchPrefix = `${prefix}${isLast ? "└── " : "├── "}`;
                const childPrefix = `${prefix}${isLast ? "    " : "│   "}`;
                const hasNestedFolders = (childMap.get(folder.id) || []).some((entry) => entry.type === "folder");
                const isExpanded = expandedFolderIds.has(folder.id);
                const disclosure = hasNestedFolders ? (isExpanded ? "▾" : "▸") : "•";

                return React.createElement(
                    "div",
                    { key: folder.id, className: "tree-node-wrap" },
                    React.createElement(
                        "button",
                        {
                            className:
                                currentFolderId === folder.id
                                    ? dragTargetFolderId === folder.id
                                        ? "tree-node active drop-target"
                                        : "tree-node active"
                                    : dragTargetFolderId === folder.id
                                        ? "tree-node drop-target"
                                        : "tree-node",
                            onClick: () => {
                                setSelectedId(folder.id);
                                openFolder(folder.id);
                                if (hasNestedFolders) {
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
                            },
                            onDragOver: (event) => {
                                if (isExternalFileDrag(event)) {
                                    event.preventDefault();
                                    setDragTargetFolderId(folder.id);
                                    return;
                                }

                                const sourceId = extractDraggedItemId(event);
                                if (sourceId == null || !canMoveItemToFolder(sourceId, folder.id)) {
                                    return;
                                }
                                event.preventDefault();
                                setDragTargetFolderId(folder.id);
                            },
                            onDragLeave: () => {
                                if (dragTargetFolderId === folder.id) {
                                    setDragTargetFolderId(null);
                                }
                            },
                            onDrop: (event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                if (isExternalFileDrag(event)) {
                                    runAction(
                                        () => importExternalDropFiles(event.dataTransfer.files, folder.id),
                                        "не удалось импортировать файлы"
                                    );
                                    return;
                                }

                                const sourceId = extractDraggedItemId(event);
                                if (sourceId == null) {
                                    return;
                                }
                                dropItemToFolder(sourceId, folder.id);
                            }
                        },
                        React.createElement(
                            "span",
                            { className: "tree-ascii" },
                            `${branchPrefix}${disclosure} ${folder.name}`
                        )
                    ),
                    hasNestedFolders && isExpanded ? renderFolderTree(folder.id, childPrefix) : null
                );
            })
        );
    }

    function renderPanelModal() {
        const titleMap = {
            account: "Аккаунт",
            devices: "Устройства",
            queue: "Очередь синхронизации",
            logs: "Логи активности"
        };

        const title = titleMap[panelModal.kind] || "Панель";

        let body = React.createElement("p", { className: "muted" }, "Нет данных");

        if (panelModal.kind === "account") {
            body = React.createElement(
                React.Fragment,
                null,
                React.createElement("p", null, `Пользователь: ${authSession?.user?.email || "unknown"}`),
                React.createElement("p", { className: "muted" }, `Key version: ${authSession?.keyVersion || "n/a"}`),
                React.createElement(
                    "div",
                    { className: "stack" },
                    React.createElement(
                        "button",
                        { className: "btn", onClick: () => handleCloudSync(true) },
                        "Синхронизировать"
                    ),
                    React.createElement(
                        "button",
                        { className: "btn danger", onClick: handleLogout, disabled: authBusy },
                        "Выйти"
                    )
                )
            );
        }

        if (panelModal.kind === "devices") {
            body = React.createElement(
                React.Fragment,
                null,
                React.createElement(
                    "div",
                    { className: "device-actions" },
                    React.createElement("button", { className: "btn", onClick: handleReloadDevices }, "Обновить"),
                    React.createElement(
                        "button",
                        { className: "btn", onClick: handleFindDevices },
                        "Найти устройства"
                    )
                ),
                authDevices.length === 0
                    ? React.createElement("p", { className: "muted" }, "Устройства аккаунта не найдены")
                    : React.createElement(
                        "ul",
                        { className: "device-list" },
                        authDevices.map((device) =>
                            React.createElement(
                                "li",
                                { key: `${device.deviceId}-${device.createdAt || "n/a"}`, className: "device-item" },
                                React.createElement(
                                    "div",
                                    { className: "device-meta" },
                                    React.createElement("strong", null, device.deviceName || device.deviceId),
                                    React.createElement("span", { className: "muted" }, device.deviceId),
                                    React.createElement("span", { className: "muted" }, device.revoked ? "revoked" : "active")
                                ),
                                !device.revoked
                                    ? React.createElement(
                                        "div",
                                        { className: "device-actions" },
                                        React.createElement(
                                            "button",
                                            {
                                                className: "btn tiny danger",
                                                onClick: () => handleRevokeDevice(device.deviceId)
                                            },
                                            "Revoke"
                                        )
                                    )
                                    : null
                            )
                        )
                    ),
                React.createElement("h4", null, "P2P online"),
                onlineDevices.length === 0
                    ? React.createElement("p", { className: "muted" }, "Другие устройства не найдены")
                    : React.createElement(
                        "ul",
                        { className: "device-list" },
                        onlineDevices.map((deviceId) => {
                            const session = sessionForDevice(deviceId);
                            const subtitle = session
                                ? `${session.state} / ${session.lastEvent}`
                                : "discovered";
                            const rtcState = rtcStateByDevice[deviceId] || "new";

                            return React.createElement(
                                "li",
                                { key: deviceId, className: "device-item" },
                                React.createElement(
                                    "div",
                                    { className: "device-meta" },
                                    React.createElement("strong", null, deviceId),
                                    React.createElement("span", { className: "muted" }, subtitle),
                                    React.createElement("span", { className: "muted" }, `RTC: ${rtcState}`)
                                ),
                                React.createElement(
                                    "div",
                                    { className: "device-actions" },
                                    React.createElement(
                                        "button",
                                        {
                                            className: "btn tiny",
                                            onClick: () => startOffer(deviceId)
                                        },
                                        "Offer"
                                    ),
                                    React.createElement(
                                        "button",
                                        {
                                            className: "btn tiny",
                                            onClick: () => sendSyncPing(deviceId)
                                        },
                                        "Encrypted Sync"
                                    )
                                )
                            );
                        })
                    )
            );
        }

        if (panelModal.kind === "queue") {
            body = React.createElement(
                React.Fragment,
                null,
                React.createElement(
                    "div",
                    { className: "device-actions" },
                    React.createElement("button", { className: "btn", onClick: handleProcessQueue }, "Обработать pending"),
                    React.createElement("button", { className: "btn", onClick: retryFailedTasks }, "Повторить failed")
                ),
                syncTasks.length === 0
                    ? React.createElement("p", { className: "muted" }, "Очередь пуста")
                    : React.createElement(
                        "ul",
                        { className: "queue-list" },
                        syncTasks.slice(0, 24).map((task) =>
                            React.createElement(
                                "li",
                                {
                                    key: task.id,
                                    className: task.status === "failed" ? "queue-item failed" : "queue-item"
                                },
                                React.createElement("div", null, `#${task.id} ${task.action} (${task.status})`),
                                task.errorMessage
                                    ? React.createElement("div", { className: "muted" }, task.errorMessage)
                                    : null,
                                task.status === "failed"
                                    ? React.createElement(
                                        "button",
                                        { className: "btn tiny", onClick: () => retryTask(task.id) },
                                        "Retry"
                                    )
                                    : null
                            )
                        )
                    )
            );
        }

        if (panelModal.kind === "logs") {
            body = React.createElement(
                React.Fragment,
                null,
                recentLogRows.length === 0
                    ? React.createElement("p", { className: "muted" }, "Логи пока пустые")
                    : React.createElement(
                        "ul",
                        { className: "queue-list" },
                        recentLogRows.map((row) =>
                            React.createElement(
                                "li",
                                { key: row.id, className: "queue-item" },
                                React.createElement("div", null, row.title),
                                React.createElement("div", { className: "muted" }, row.detail),
                                row.when
                                    ? React.createElement("div", { className: "muted" }, formatDate(row.when))
                                    : null
                            )
                        )
                    )
            );
        }

        return React.createElement(
            "div",
            { className: "modal-backdrop", onClick: closePanelModal },
            React.createElement(
                "div",
                { className: "modal-card modal-card-wide", onClick: (event) => event.stopPropagation() },
                React.createElement(
                    "div",
                    { className: "modal-head" },
                    React.createElement("h3", null, title),
                    React.createElement("button", { className: "btn tiny", onClick: closePanelModal }, "Закрыть")
                ),
                body
            )
        );
    }

    if (!authSession) {
        return React.createElement(
            "div",
            { className: "auth-shell" },
            React.createElement(
                "div",
                { className: "auth-card" },
                React.createElement("h1", null, "CodeMate Drive"),
                React.createElement("p", { className: "muted" }, "Загрузка сессии...")
            )
        );
    }

    if (!authSession.authenticated) {
        return React.createElement(
            "div",
            { className: "auth-shell" },
            React.createElement(
                "div",
                { className: "auth-card" },
                React.createElement("h1", null, "Вход в CodeMate Drive"),
                React.createElement(
                    "p",
                    { className: "muted" },
                    "Основной интерфейс откроется после успешной аутентификации."
                ),
                React.createElement(
                    "div",
                    { className: "stack" },
                    React.createElement("input", {
                        className: "search-input",
                        style: { width: "100%" },
                        placeholder: "Email",
                        type: "email",
                        value: authForm.email,
                        onChange: (event) => updateAuthField("email", event.target.value),
                        disabled: authBusy,
                        autoComplete: "off",
                        autoCapitalize: "none",
                        autoCorrect: "off",
                        spellCheck: false
                    }),
                    React.createElement("input", {
                        className: "search-input",
                        style: { width: "100%" },
                        placeholder: "Пароль",
                        type: "password",
                        value: authForm.password,
                        onChange: (event) => updateAuthField("password", event.target.value),
                        disabled: authBusy,
                        autoComplete: "new-password",
                        autoCapitalize: "none",
                        autoCorrect: "off",
                        spellCheck: false
                    }),
                    React.createElement("input", {
                        className: "search-input",
                        style: { width: "100%" },
                        placeholder: "Имя устройства (опционально)",
                        value: authForm.deviceName,
                        onChange: (event) => updateAuthField("deviceName", event.target.value),
                        disabled: authBusy,
                        autoComplete: "off",
                        autoCapitalize: "none",
                        autoCorrect: "off",
                        spellCheck: false
                    }),
                    React.createElement(
                        "button",
                        { className: "btn", onClick: handleLogin, disabled: authBusy },
                        authBusy ? "Выполняется..." : "Войти"
                    ),
                    React.createElement(
                        "button",
                        { className: "btn", onClick: handleRegister, disabled: authBusy },
                        authBusy ? "Выполняется..." : "Создать аккаунт"
                    )
                ),
                syncNotice
                    ? React.createElement("div", { className: "alert danger" }, syncNotice)
                    : null
            )
        );
    }

    return React.createElement(
        "div",
        {
            className: "layout",
            ref: layoutRef,
            style: {
                "--left-pane": `${leftPaneWidth}px`,
                "--right-pane": `${rightPaneWidth}px`
            }
        },
        React.createElement(
            "header",
            { className: "top" },
            React.createElement(
                "div",
                { className: "top-left" },
                React.createElement("strong", null, "CodeMate Drive Desktop"),
                React.createElement("span", { className: "muted" }, "Локальная SQLite модель")
            ),
            React.createElement(
                "div",
                { className: "top-main" },
                React.createElement(
                    "div",
                    { className: "top-actions" },
                    React.createElement(
                        "button",
                        {
                            className: "btn",
                            onClick: handleFindDevices
                        },
                        "Найти устройства"
                    ),
                    React.createElement(
                        "button",
                        {
                            className: "btn",
                            onClick: () => handleCloudSync(true)
                        },
                        "Синхронизировать"
                    ),
                    React.createElement(
                        "button",
                        {
                            className: "btn",
                            onClick: () => openPanelModal("account")
                        },
                        "Аккаунт"
                    ),
                    React.createElement(
                        "button",
                        { className: "btn", onClick: () => openPanelModal("devices") },
                        "Устройства"
                    ),
                    React.createElement(
                        "button",
                        { className: "btn", onClick: () => openPanelModal("queue") },
                        "Очередь"
                    ),
                    React.createElement(
                        "button",
                        { className: "btn", onClick: () => openPanelModal("logs") },
                        "Логи"
                    ),
                    React.createElement(
                        "button",
                        { className: "btn danger", onClick: handleLogout, disabled: authBusy },
                        "Выйти"
                    )
                ),
                React.createElement(
                    "div",
                    { className: "top-status" },
                    React.createElement(
                        "span",
                        { className: "pill" },
                        isBusy ? "Files: loading" : `Sync: ${syncState}`
                    ),
                    React.createElement("span", { className: "pill info" }, `Conflicts: ${conflictFilesCount}`)
                )
            )
        ),
        React.createElement(
            "aside",
            { className: "left" },
            React.createElement(
                "div",
                { className: "left-block" },
                React.createElement("h3", null, "Навигация и дерево"),
                React.createElement(
                    "div",
                    { className: "menu section-menu" },
                    sectionItems.map((item) =>
                        React.createElement(
                            "button",
                            {
                                key: item.key,
                                className: view === item.key ? "menu-item active" : "menu-item",
                                onClick: () => setView(item.key)
                            },
                            item.label
                        )
                    )
                ),
                React.createElement("h3", { className: "tree-title" }, "Древо папок"),
                React.createElement(
                    "button",
                    {
                        className:
                            currentFolderId === 1
                                ? dragTargetFolderId === 1
                                    ? "tree-node active drop-target"
                                    : "tree-node active"
                                : dragTargetFolderId === 1
                                    ? "tree-node drop-target"
                                    : "tree-node",
                        onClick: () => {
                            if (expandedFolderIds.has(1)) {
                                setExpandedFolderIds((prev) => {
                                    const next = new Set(prev);
                                    next.delete(1);
                                    return next;
                                });
                                return;
                            }

                            setExpandedFolderIds((prev) => new Set(prev).add(1));
                            openFolder(1);
                        },
                        onDragOver: (event) => {
                            if (isExternalFileDrag(event)) {
                                event.preventDefault();
                                setDragTargetFolderId(1);
                                return;
                            }

                            const sourceId = extractDraggedItemId(event);
                            if (sourceId == null || !canMoveItemToFolder(sourceId, 1)) {
                                return;
                            }
                            event.preventDefault();
                            setDragTargetFolderId(1);
                        },
                        onDragLeave: () => {
                            if (dragTargetFolderId === 1) {
                                setDragTargetFolderId(null);
                            }
                        },
                        onDrop: (event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            if (isExternalFileDrag(event)) {
                                runAction(
                                    () => importExternalDropFiles(event.dataTransfer.files, 1),
                                    "не удалось импортировать файлы"
                                );
                                return;
                            }

                            const sourceId = extractDraggedItemId(event);
                            if (sourceId == null) {
                                return;
                            }
                            dropItemToFolder(sourceId, 1);
                        }
                    },
                    React.createElement(
                        "span",
                        { className: "tree-ascii tree-root-label" },
                        `${expandedFolderIds.has(1) ? "▾" : "▸"} ${authSession?.deviceName || "This device"}`
                    )
                ),
                expandedFolderIds.has(1) ? renderFolderTree(1, "") : null
            )
        ),
        React.createElement("div", {
            className: "pane-grip pane-grip-left",
            onMouseDown: () => startPaneResize("left")
        }),
        React.createElement(
            "main",
            { className: "center" },
            React.createElement("h2", null, "Содержимое папки"),
            React.createElement(
                "div",
                { className: "center-search" },
                React.createElement("input", {
                    className: "search-input",
                    placeholder: "Поиск по всему хранилищу (например *.png или photo.png)",
                    value: searchDraft,
                    onChange: (event) => setSearchDraft(event.target.value)
                })
            ),
            React.createElement(
                "div",
                { className: "path-bar" },
                folderPath.map((segment, index) =>
                    React.createElement(
                        "button",
                        {
                            key: `${segment.id}-${index}`,
                            className: "path-part",
                            onClick: () => openFolder(segment.id)
                        },
                        index === folderPath.length - 1 ? segment.name : `${segment.name} /`
                    )
                )
            ),
            React.createElement(
                "div",
                { className: "muted" },
                isGlobalSearchMode
                    ? `Глобальный поиск: ${visibleItems.length} результатов`
                    : `Показано: ${visibleItems.length}`
            ),
            React.createElement(
                "div",
                { className: "center-toolbar" },
                React.createElement(
                    "div",
                    { className: "center-toolbar-left" },
                    React.createElement(
                        "button",
                        { className: "btn", onClick: () => openCreateDialog("file") },
                        "+ Файл"
                    ),
                    React.createElement(
                        "button",
                        { className: "btn", onClick: () => openCreateDialog("folder") },
                        "+ Папка"
                    ),
                    React.createElement(
                        "button",
                        { className: "btn", onClick: handleProcessQueue },
                        "Обработать очередь"
                    ),
                    view === "trash"
                        ? React.createElement(
                            "button",
                            { className: "btn danger", onClick: handleEmptyTrash },
                            "Очистить корзину"
                        )
                        : null
                ),
                React.createElement(
                    "div",
                    { className: "center-toolbar-right" },
                    React.createElement(
                        "span",
                        { className: "pill" },
                        `Selected: ${selectedIds.length}`
                    ),
                    React.createElement(
                        "button",
                        {
                            className: "btn",
                            onClick: () => {
                                const visibleIds = visibleItems.map((item) => item.id);
                                setSelectedIds(visibleIds);
                                setSelectedId(visibleIds[0] || null);
                            }
                        },
                        "Выбрать видимые"
                    ),
                    React.createElement(
                        "button",
                        { className: "btn", onClick: clearSelection },
                        "Сброс выбора"
                    ),
                    React.createElement(
                        "button",
                        { className: "btn", onClick: () => openFolder(1) },
                        "В корень"
                    )
                )
            ),
            React.createElement(
                "div",
                {
                    className: isDragOverCenterList ? "file-list drop-target" : "file-list",
                    onDragOver: (event) => {
                        if (isExternalFileDrag(event)) {
                            event.preventDefault();
                            setIsDragOverCenterList(true);
                            return;
                        }

                        const sourceId = extractDraggedItemId(event);
                        if (sourceId == null || !canMoveItemToFolder(sourceId, currentFolderId)) {
                            return;
                        }
                        event.preventDefault();
                        setIsDragOverCenterList(true);
                    },
                    onDragLeave: (event) => {
                        if (!event.currentTarget.contains(event.relatedTarget)) {
                            setIsDragOverCenterList(false);
                        }
                    },
                    onDrop: (event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        if (isExternalFileDrag(event)) {
                            setIsDragOverCenterList(false);
                            runAction(
                                () => importExternalDropFiles(event.dataTransfer.files, currentFolderId),
                                "не удалось импортировать файлы"
                            );
                            return;
                        }

                        const sourceId = extractDraggedItemId(event);
                        if (sourceId == null) {
                            setIsDragOverCenterList(false);
                            return;
                        }
                        dropItemToFolder(sourceId, currentFolderId);
                    }
                },
                React.createElement(
                    "div",
                    { className: "file-row header" },
                    React.createElement("b", { className: "file-cell" }, "Name"),
                    React.createElement("b", { className: "file-cell" }, "Type"),
                    React.createElement("b", { className: "file-cell" }, "State"),
                    React.createElement("b", { className: "file-cell" }, "Updated")
                ),
                visibleItems.map((item) =>
                    React.createElement(
                        "button",
                        {
                            key: item.id,
                            className:
                                selectedIds.includes(item.id)
                                    ? dragItemId === item.id
                                        ? "file-row selectable active dragging"
                                        : "file-row selectable active"
                                    : dragItemId === item.id
                                        ? "file-row selectable dragging"
                                        : dragTargetCenterFolderId === item.id && item.type === "folder"
                                            ? "file-row selectable drop-target"
                                            : "file-row selectable",
                            onClick: (event) => {
                                if (event.ctrlKey || event.metaKey) {
                                    toggleItemSelection(item.id);
                                    setSelectedId(item.id);
                                    return;
                                }

                                selectOnly(item.id);
                                if (item.type === "folder") {
                                    openFolder(item.id);
                                }
                            },
                            onContextMenu: (event) => openContextMenu(event, item.id),
                            title: item.name,
                            draggable: true,
                            onDragStart: (event) => {
                                event.dataTransfer?.setData("text/codemate-item-id", String(item.id));
                                event.dataTransfer?.setData("text/plain", String(item.id));
                                if (event.dataTransfer) {
                                    event.dataTransfer.effectAllowed = "move";
                                }
                                setDragItemId(item.id);
                                setDragTargetFolderId(null);
                                setDragTargetCenterFolderId(null);
                            },
                            onDragEnd: () => {
                                setDragItemId(null);
                                setDragTargetFolderId(null);
                                setDragTargetCenterFolderId(null);
                                setIsDragOverCenterList(false);
                            },
                            onDragOver: (event) => {
                                if (item.type !== "folder") {
                                    return;
                                }

                                if (isExternalFileDrag(event)) {
                                    event.preventDefault();
                                    setDragTargetCenterFolderId(item.id);
                                    return;
                                }

                                const sourceId = extractDraggedItemId(event);
                                if (sourceId == null || !canMoveItemToFolder(sourceId, item.id)) {
                                    return;
                                }

                                event.preventDefault();
                                setDragTargetCenterFolderId(item.id);
                            },
                            onDragLeave: () => {
                                if (dragTargetCenterFolderId === item.id) {
                                    setDragTargetCenterFolderId(null);
                                }
                            },
                            onDrop: (event) => {
                                if (item.type !== "folder") {
                                    return;
                                }

                                event.preventDefault();
                                event.stopPropagation();
                                if (isExternalFileDrag(event)) {
                                    runAction(
                                        () => importExternalDropFiles(event.dataTransfer.files, item.id),
                                        "не удалось импортировать файлы"
                                    );
                                    return;
                                }

                                const sourceId = extractDraggedItemId(event);
                                if (sourceId == null) {
                                    return;
                                }
                                dropItemToFolder(sourceId, item.id);
                            }
                        },
                        React.createElement("span", { className: "file-cell name" }, item.name),
                        React.createElement("span", { className: "file-cell" }, item.type),
                        React.createElement(
                            "span",
                            { className: "file-cell" },
                            item.isDeleted
                                ? "trashed"
                                : isConflictCopyName(item.name)
                                    ? "conflict-copy"
                                    : item.isFavorite
                                        ? "favorite"
                                        : "active"
                        ),
                        React.createElement("span", { className: "file-cell" }, formatDate(item.updatedAt))
                    )
                )
            )
        ),
        React.createElement("div", {
            className: "pane-grip pane-grip-right",
            onMouseDown: () => startPaneResize("right")
        }),
        React.createElement(
            "aside",
            { className: "right" },
            React.createElement("h3", null, "Предпросмотр"),
            !selected
                ? React.createElement("p", { className: "muted" }, "Выберите файл для просмотра.")
                : React.createElement(
                    React.Fragment,
                    null,
                    React.createElement("p", { className: "muted" }, selected.name),
                    selected.type === "file"
                        ? React.createElement(
                            "div",
                            { className: "preview-window" },
                            React.createElement(
                                "div",
                                { className: "preview-window-head" },
                                React.createElement("strong", null, previewState.sourceName || selected.name),
                                React.createElement(
                                    "div",
                                    { className: "device-actions" },
                                    previewState.kind === "table" && tableSheets.names.length > 1
                                        ? React.createElement(
                                            "select",
                                            {
                                                className: "search-input preview-select",
                                                value: String(tableSheets.activeIndex),
                                                onChange: (event) => selectTableSheet(event.target.value)
                                            },
                                            tableSheets.names.map((name, idx) =>
                                                React.createElement(
                                                    "option",
                                                    { key: `sheet-${idx}`, value: String(idx) },
                                                    name || `Sheet ${idx + 1}`
                                                )
                                            )
                                        )
                                        : null,
                                    previewState.kind === "pdf" || previewState.kind === "document-page"
                                        ? React.createElement(
                                            React.Fragment,
                                            null,
                                            React.createElement(
                                                "button",
                                                {
                                                    className: "btn tiny",
                                                    onClick: () => changePreviewPage(-1),
                                                    disabled: previewState.page <= 1
                                                },
                                                "Назад"
                                            ),
                                            React.createElement(
                                                "span",
                                                { className: "muted" },
                                                `${previewState.page}/${previewState.totalPages || 1}`
                                            ),
                                            React.createElement(
                                                "button",
                                                {
                                                    className: "btn tiny",
                                                    onClick: () => changePreviewPage(1),
                                                    disabled: previewState.page >= previewState.totalPages
                                                },
                                                "Вперед"
                                            )
                                        )
                                        : null
                                )
                            ),
                            previewState.loading
                                ? React.createElement("p", { className: "muted" }, "Подготовка предпросмотра...")
                                : null,
                            previewState.error
                                ? React.createElement("div", { className: "alert danger" }, previewState.error)
                                : null,
                            !previewState.loading && previewState.kind === "none"
                                ? React.createElement(
                                    "p",
                                    { className: "muted" },
                                    "Нажмите \"Просмотреть файл\", чтобы открыть окно предпросмотра."
                                )
                                : null,
                            previewState.kind === "text-editor"
                                ? React.createElement(
                                    "div",
                                    { className: "editor-paper" },
                                    React.createElement("pre", { className: "editor-paper-code" }, previewState.text || "")
                                )
                                : null,
                            previewState.kind === "document-page"
                                ? React.createElement(
                                    "div",
                                    { className: "doc-page-wrap" },
                                    React.createElement(
                                        "article",
                                        { className: "doc-page" },
                                        React.createElement("pre", { className: "doc-page-content" }, previewState.text || "")
                                    )
                                )
                                : null,
                            previewState.kind === "table"
                                ? React.createElement(
                                    "div",
                                    { className: "table-preview-wrap" },
                                    React.createElement(
                                        "table",
                                        { className: "table-preview" },
                                        React.createElement(
                                            "thead",
                                            null,
                                            React.createElement(
                                                "tr",
                                                null,
                                                (tablePreview.headers.length > 0 ? tablePreview.headers : ["Column 1"]).map((header, idx) =>
                                                    React.createElement("th", { key: `h-${idx}` }, header || `Column ${idx + 1}`)
                                                )
                                            )
                                        ),
                                        React.createElement(
                                            "tbody",
                                            null,
                                            (tablePreview.rows.length > 0 ? tablePreview.rows : [[""]]).map((row, rowIdx) =>
                                                React.createElement(
                                                    "tr",
                                                    { key: `r-${rowIdx}` },
                                                    (Array.isArray(row) ? row : [row]).map((cell, colIdx) =>
                                                        React.createElement("td", { key: `c-${rowIdx}-${colIdx}` }, String(cell || ""))
                                                    )
                                                )
                                            )
                                        )
                                    )
                                )
                                : null,
                            previewState.kind === "image"
                                ? React.createElement("img", {
                                    className: "preview-media",
                                    src: previewState.text,
                                    alt: previewState.sourceName || selected.name
                                })
                                : null,
                            previewState.kind === "audio"
                                ? React.createElement("audio", {
                                    className: "preview-media",
                                    controls: true,
                                    src: previewState.text
                                })
                                : null,
                            previewState.kind === "video"
                                ? React.createElement("video", {
                                    className: "preview-media",
                                    controls: true,
                                    src: previewState.text
                                })
                                : null,
                            previewState.kind === "pdf"
                                ? React.createElement(
                                    "div",
                                    { className: "pdf-canvas-wrap" },
                                    React.createElement("canvas", { ref: pdfCanvasRef, className: "pdf-canvas" })
                                )
                                : null,
                            previewState.kind === "unsupported"
                                ? React.createElement(
                                    "div",
                                    { className: "alert warning" },
                                    React.createElement(
                                        "div",
                                        { className: "stack" },
                                        React.createElement(
                                            "span",
                                            null,
                                            previewState.text || "Этот формат пока не поддерживает inline-предпросмотр."
                                        ),
                                        selected && fileExtension(selected.name) === "doc"
                                            ? React.createElement(
                                                "button",
                                                { className: "btn", onClick: downloadSelectedFile },
                                                "Скачать DOC"
                                            )
                                            : null
                                    )
                                )
                                : null
                        )
                        : React.createElement("p", { className: "muted" }, "Предпросмотр папки недоступен.")
                ),
            syncNotice
                ? React.createElement("div", { className: "alert warning" }, syncNotice)
                : null,
            conflictFilesCount > 0
                ? React.createElement(
                    "div",
                    { className: "alert warning" },
                    `Обнаружены conflict-копии: ${conflictFilesCount}`
                )
                : null,
            failedTasksCount > 0
                ? React.createElement(
                    "div",
                    { className: "alert danger" },
                    React.createElement(
                        "span",
                        null,
                        `Задач со статусом failed: ${failedTasksCount}`
                    ),
                    React.createElement(
                        "button",
                        { className: "btn tiny", onClick: retryFailedTasks },
                        "Повторить failed"
                    )
                )
                : null,
            React.createElement("p", { className: "muted" }, `App version: ${window.codemate?.version || "n/a"}`),
            panelModal.open
                ? renderPanelModal()
                : null,
            itemDialog.open
                ? React.createElement(
                    "div",
                    { className: "modal-backdrop" },
                    React.createElement(
                        "div",
                        { className: "modal-card" },
                        React.createElement("h3", null, itemDialog.title || "Операция"),
                        React.createElement("input", {
                            className: "search-input",
                            style: { width: "100%" },
                            placeholder: "Имя",
                            value: itemDialog.name,
                            onChange: (event) =>
                                setItemDialog((prev) => ({ ...prev, name: event.target.value })),
                            autoFocus: true
                        }),
                        React.createElement(
                            "div",
                            { className: "device-actions" },
                            React.createElement(
                                "button",
                                { className: "btn", onClick: handleSubmitItemDialog },
                                "Сохранить"
                            ),
                            React.createElement(
                                "button",
                                { className: "btn", onClick: closeItemDialog },
                                "Отмена"
                            )
                        )
                    )
                )
                : null,
            contextMenu.open
                ? React.createElement(
                    "div",
                    {
                        className: "context-menu",
                        style: {
                            left: `${contextMenu.x}px`,
                            top: `${contextMenu.y}px`
                        },
                        onClick: (event) => event.stopPropagation()
                    },
                    React.createElement(
                        "button",
                        { onClick: () => runContextAction("rename") },
                        "Переименовать"
                    ),
                    React.createElement(
                        "button",
                        { onClick: () => runContextAction("favorite") },
                        "В избранное / убрать"
                    ),
                    React.createElement(
                        "button",
                        { onClick: () => runContextAction("move") },
                        "Переместить..."
                    ),
                    React.createElement(
                        "button",
                        { onClick: () => runContextAction("download") },
                        "Скачать файл..."
                    ),
                    React.createElement(
                        "button",
                        { onClick: () => runContextAction("restore") },
                        "Восстановить"
                    ),
                    React.createElement(
                        "button",
                        { onClick: () => runContextAction("delete") },
                        "Удалить"
                    )
                )
                : null
        )
    );
}

async function bootstrap() {
    await ensureReactRuntime();

    if (!React || !createRoot) {
        renderFatal("Failed to bootstrap UI: React runtime is not loaded.");
        throw new Error("React runtime is not available in renderer context");
    }

    if (!codemateApi) {
        renderFatal("Failed to bootstrap UI: preload API is not available (window.codemate is undefined).");
        throw new Error("Preload API is not available in renderer context");
    }

    createRoot(document.getElementById("root")).render(React.createElement(App));
}

bootstrap().catch((error) => {
    const message = error && error.message ? error.message : String(error);
    renderFatal(message);
    throw error;
});
