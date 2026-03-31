const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { app } = require("electron");

function hasColumn(db, tableName, columnName) {
    const rows = db.prepare(`PRAGMA table_info(${tableName})`).all();
    return rows.some((row) => row.name === columnName);
}

function ensureColumn(db, tableName, columnName, ddl) {
    if (hasColumn(db, tableName, columnName)) {
        return;
    }
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${ddl}`);
}

function ensureDesktopSchema(db) {
    ensureColumn(db, "files", "owner_key", "owner_key TEXT NOT NULL DEFAULT 'guest:default'");
    ensureColumn(db, "files", "parent_id", "parent_id INTEGER");
    ensureColumn(db, "files", "is_favorite", "is_favorite INTEGER NOT NULL DEFAULT 0");
    ensureColumn(db, "files", "is_deleted", "is_deleted INTEGER NOT NULL DEFAULT 0");
    ensureColumn(db, "files", "content", "content TEXT");
    ensureColumn(db, "files", "updated_at", "updated_at TEXT NOT NULL DEFAULT (datetime('now'))");
    ensureColumn(db, "files", "created_at", "created_at TEXT NOT NULL DEFAULT (datetime('now'))");

    ensureColumn(db, "sync_tasks", "owner_key", "owner_key TEXT NOT NULL DEFAULT 'guest:default'");
    ensureColumn(db, "sync_tasks", "entity_type", "entity_type TEXT NOT NULL DEFAULT 'file'");
    ensureColumn(db, "sync_tasks", "entity_id", "entity_id INTEGER");
    ensureColumn(db, "sync_tasks", "payload", "payload TEXT");
    ensureColumn(db, "sync_tasks", "status", "status TEXT NOT NULL DEFAULT 'pending'");
    ensureColumn(db, "sync_tasks", "error_message", "error_message TEXT");
    ensureColumn(db, "sync_tasks", "created_at", "created_at TEXT NOT NULL DEFAULT (datetime('now'))");
    ensureColumn(db, "sync_tasks", "updated_at", "updated_at TEXT NOT NULL DEFAULT (datetime('now'))");

    db.exec(`
        CREATE INDEX IF NOT EXISTS idx_files_owner ON files(owner_key);
    CREATE INDEX IF NOT EXISTS idx_files_parent ON files(parent_id);
    CREATE INDEX IF NOT EXISTS idx_files_deleted ON files(is_deleted);
    CREATE INDEX IF NOT EXISTS idx_files_favorite ON files(is_favorite);
        CREATE INDEX IF NOT EXISTS idx_sync_tasks_owner ON sync_tasks(owner_key);
    CREATE INDEX IF NOT EXISTS idx_sync_tasks_status ON sync_tasks(status);
  `);
}

function openDb() {
    const userDataPath = app.getPath("userData");
    const dbPath = path.join(userDataPath, "codemate-desktop.db");
    const db = new DatabaseSync(dbPath);

    db.exec("PRAGMA journal_mode = WAL");

    db.exec(`
    CREATE TABLE IF NOT EXISTS files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
            owner_key TEXT NOT NULL DEFAULT 'guest:default',
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('file', 'folder')),
      parent_id INTEGER,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      content TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

        CREATE INDEX IF NOT EXISTS idx_files_parent ON files(parent_id);
    CREATE INDEX IF NOT EXISTS idx_files_deleted ON files(is_deleted);
    CREATE INDEX IF NOT EXISTS idx_files_favorite ON files(is_favorite);

    CREATE TABLE IF NOT EXISTS sync_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
            owner_key TEXT NOT NULL DEFAULT 'guest:default',
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      action TEXT NOT NULL,
      payload TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'syncing', 'completed', 'failed')),
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

          CREATE INDEX IF NOT EXISTS idx_sync_tasks_status ON sync_tasks(status);
  `);

    ensureDesktopSchema(db);

    const rootExists = db.prepare("SELECT id FROM files WHERE id = 1").get();
    if (!rootExists) {
        db.prepare(
            "INSERT INTO files (id, name, type, parent_id, content) VALUES (1, ?, 'folder', NULL, NULL)"
        ).run("Root");
    }

    const seedCount = db
        .prepare("SELECT COUNT(*) AS total FROM files WHERE id <> 1")
        .get().total;

    if (seedCount === 0) {
        db.prepare(
            "INSERT INTO files (owner_key, name, type, parent_id, content) VALUES ('guest:default', ?, 'file', 1, ?)"
        ).run("README.md", "Добро пожаловать в CodeMate Drive Desktop");

        db.prepare(
            "INSERT INTO files (owner_key, name, type, parent_id, content) VALUES ('guest:default', ?, 'file', 1, ?)"
        ).run("notes.txt", "Это локальная SQLite модель файлового менеджера");

        db.prepare(
            "INSERT INTO files (owner_key, name, type, parent_id, content) VALUES ('guest:default', ?, 'folder', 1, NULL)"
        ).run("Projects");
    }

    return db;
}

module.exports = { openDb };
