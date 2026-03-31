const assert = require("node:assert/strict");
const test = require("node:test");
const { SyncProcessor } = require("../apps/desktop/src/main/syncProcessor");

test("sync processor retries stale syncing tasks with backoff and enforces max retries", () => {
    let now = Date.UTC(2026, 0, 1, 0, 0, 0);
    const tasks = [
        {
            id: 1,
            status: "syncing",
            updatedAt: new Date(now - 20_000).toISOString(),
            errorMessage: null
        }
    ];

    const filesService = {
        listSyncTasks() {
            return tasks.map((task) => ({ ...task }));
        },
        setSyncTaskStatus(id, status, errorMessage = null) {
            const task = tasks.find((item) => item.id === id);
            task.status = status;
            task.errorMessage = errorMessage;
            task.updatedAt = new Date(now).toISOString();
            return { ok: true };
        }
    };

    const processor = new SyncProcessor(filesService, {
        now: () => now,
        syncTimeoutMs: 10_000,
        baseRetryDelayMs: 2_000,
        maxRetryDelayMs: 30_000,
        maxRetries: 2
    });

    processor.processOnce();
    assert.equal(tasks[0].status, "failed");
    assert.match(tasks[0].errorMessage, /Retry 1\/2/);

    processor.processOnce();
    assert.equal(tasks[0].status, "failed");

    now += 2_100;
    processor.processOnce();
    assert.equal(tasks[0].status, "pending");

    tasks[0].status = "syncing";
    tasks[0].updatedAt = new Date(now - 20_000).toISOString();
    processor.processOnce();
    assert.equal(tasks[0].status, "failed");
    assert.match(tasks[0].errorMessage, /Retry 2\/2/);

    now += 4_100;
    processor.processOnce();
    assert.equal(tasks[0].status, "pending");

    tasks[0].status = "syncing";
    tasks[0].updatedAt = new Date(now - 20_000).toISOString();
    processor.processOnce();
    assert.equal(tasks[0].status, "failed");
    assert.equal(tasks[0].errorMessage, "Exceeded sync retry limit");

    now += 60_000;
    processor.processOnce();
    assert.equal(tasks[0].status, "failed");
});
