class SyncProcessor {
    constructor(filesService, options = {}) {
        this.filesService = filesService;
        this.timer = null;
        this.now = typeof options.now === "function" ? options.now : () => Date.now();
        this.syncTimeoutMs = Number(options.syncTimeoutMs || 15_000);
        this.baseRetryDelayMs = Number(options.baseRetryDelayMs || 2_000);
        this.maxRetryDelayMs = Number(options.maxRetryDelayMs || 30_000);
        this.maxRetries = Number(options.maxRetries || 4);
        this.retryAttempts = new Map();
    }

    start() {
        if (this.timer) {
            return;
        }

        this.timer = setInterval(() => {
            this.processOnce();
        }, 2500);
    }

    stop() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    processOnce() {
        const tasks = this.filesService.listSyncTasks();
        const now = this.now();

        for (const task of tasks) {
            if (task.status === "completed") {
                this.retryAttempts.delete(task.id);
                continue;
            }

            if (task.status === "syncing") {
                const updatedAt = toEpochMs(task.updatedAt);
                if (now - updatedAt >= this.syncTimeoutMs) {
                    const attempts = (this.retryAttempts.get(task.id) || 0) + 1;
                    this.retryAttempts.set(task.id, attempts);

                    if (attempts > this.maxRetries) {
                        this.filesService.setSyncTaskStatus(
                            task.id,
                            "failed",
                            "Exceeded sync retry limit"
                        );
                    } else {
                        this.filesService.setSyncTaskStatus(
                            task.id,
                            "failed",
                            `Ack timeout. Retry ${attempts}/${this.maxRetries}`
                        );
                    }
                }
                continue;
            }

            if (task.status === "failed") {
                const attempts = this.retryAttempts.get(task.id) || 0;
                if (attempts === 0 || attempts > this.maxRetries) {
                    continue;
                }

                const updatedAt = toEpochMs(task.updatedAt);
                const retryDelayMs = Math.min(
                    this.baseRetryDelayMs * Math.pow(2, Math.max(attempts - 1, 0)),
                    this.maxRetryDelayMs
                );

                if (now - updatedAt >= retryDelayMs) {
                    this.filesService.setSyncTaskStatus(task.id, "pending", null);
                }
            }
        }

        return tasks.filter((task) => task.status === "pending").length;
    }
}

function toEpochMs(value) {
    if (!value) {
        return 0;
    }

    const normalized = String(value).includes("T")
        ? String(value)
        : String(value).replace(" ", "T") + "Z";

    const parsed = Date.parse(normalized);
    return Number.isNaN(parsed) ? 0 : parsed;
}

module.exports = { SyncProcessor };
