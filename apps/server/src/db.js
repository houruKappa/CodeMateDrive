const Database = require("better-sqlite3");
const { config } = require("./config");

const db = new Database(config.dbPath);

db.pragma("journal_mode = WAL");

function hasColumn(tableName, columnName) {
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return rows.some((row) => row.name === columnName);
}

function ensureColumn(tableName, columnName, ddl) {
  if (hasColumn(tableName, columnName)) {
    return;
  }
  db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${ddl}`);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    public_key TEXT NOT NULL,
    encrypted_private_key TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    device_name TEXT,
    public_key TEXT,
    revoked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, device_id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS refresh_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS repos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL,
    name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (owner_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS repo_access (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    repo_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(repo_id, user_id),
    FOREIGN KEY (repo_id) REFERENCES repos(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS repo_key_envelopes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    repo_id INTEGER NOT NULL,
    file_id TEXT NOT NULL,
    recipient_user_id INTEGER NOT NULL,
    algorithm TEXT NOT NULL DEFAULT 'RSA-OAEP-SHA256',
    wrapped_file_key TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(repo_id, file_id, recipient_user_id),
    FOREIGN KEY (repo_id) REFERENCES repos(id),
    FOREIGN KEY (recipient_user_id) REFERENCES users(id)
  );

  CREATE INDEX IF NOT EXISTS idx_repo_key_envelopes_repo_file
    ON repo_key_envelopes(repo_id, file_id);

  CREATE TABLE IF NOT EXISTS repo_commits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    repo_id INTEGER NOT NULL,
    commit_hash TEXT NOT NULL,
    parent_hash TEXT,
    author TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    message TEXT NOT NULL,
    files_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(repo_id, commit_hash),
    FOREIGN KEY (repo_id) REFERENCES repos(id)
  );

  CREATE TABLE IF NOT EXISTS repo_blobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    repo_id INTEGER NOT NULL,
    blob_hash TEXT NOT NULL,
    content_base64 TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(repo_id, blob_hash),
    FOREIGN KEY (repo_id) REFERENCES repos(id)
  );

  CREATE INDEX IF NOT EXISTS idx_repo_commits_repo_created
    ON repo_commits(repo_id, created_at);

  CREATE INDEX IF NOT EXISTS idx_repo_blobs_repo_hash
    ON repo_blobs(repo_id, blob_hash);

  CREATE TABLE IF NOT EXISTS user_drive_snapshots (
    user_id INTEGER PRIMARY KEY,
    snapshot_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS user_device_snapshots (
    user_id INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    source TEXT,
    snapshot_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, device_id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE INDEX IF NOT EXISTS idx_user_device_snapshots_user
    ON user_device_snapshots(user_id);
`);

ensureColumn("users", "key_version", "key_version INTEGER NOT NULL DEFAULT 1");
ensureColumn("users", "keys_rotated_at", "keys_rotated_at TEXT");

module.exports = { db };
