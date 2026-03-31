import Dexie from "dexie";

export const mobileDb = new Dexie("codemate_mobile");

mobileDb.version(1).stores({
    files: "++id,name,type,parentId,isFavorite,updatedAt",
    repos: "++id,name,updatedAt",
    syncQueue: "++id,action,status,createdAt"
});

mobileDb.version(2).stores({
    files: "++id,name,type,parentId,isFavorite,updatedAt,mimeType",
    repos: "++id,name,updatedAt",
    syncQueue: "++id,action,status,createdAt"
});

export async function seedMobileDb() {
    const filesCount = await mobileDb.files.count();
    if (filesCount === 0) {
        await mobileDb.files.bulkAdd([
            {
                name: "quick-notes.md",
                type: "file",
                content: "# Quick notes\n\nWelcome to CodeMate Mobile.",
                mimeType: "text/markdown",
                parentId: null,
                isFavorite: 1,
                updatedAt: new Date().toISOString()
            },
            {
                name: "Scans",
                type: "folder",
                content: null,
                mimeType: null,
                parentId: null,
                isFavorite: 0,
                updatedAt: new Date().toISOString()
            }
        ]);
    }

    const reposCount = await mobileDb.repos.count();
    if (reposCount === 0) {
        await mobileDb.repos.bulkAdd([
            { name: "team-project", updatedAt: new Date().toISOString() },
            { name: "my-app", updatedAt: new Date().toISOString() }
        ]);
    }

    const queueCount = await mobileDb.syncQueue.count();
    if (queueCount === 0) {
        await mobileDb.syncQueue.bulkAdd([
            { action: "upload quick-notes.md", status: "pending", createdAt: new Date().toISOString() },
            { action: "download team-project", status: "completed", createdAt: new Date().toISOString() }
        ]);
    }
}
