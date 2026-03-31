const assert = require("node:assert/strict");
const test = require("node:test");
const Database = require("better-sqlite3");
const { createFilesService } = require("../apps/desktop/src/main/filesService");

function createTestDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE files (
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

    CREATE TABLE sync_tasks (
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
  `);

  db.prepare(
    "INSERT INTO files (id, owner_key, name, type, parent_id, content) VALUES (1, 'guest:default', 'Root', 'folder', NULL, NULL)"
  ).run();

  return db;
}

function latestTaskByAction(service, action) {
  return service.listSyncTasks().find((task) => task.action === action);
}

function taskByActionAndEntity(service, action, entityId) {
  return service
    .listSyncTasks()
    .find((task) => task.action === action && Number(task.entityId) === Number(entityId));
}

test("encrypted sync packets cover create/rename/favorite/trash/restore/delete", () => {
  const dbA = createTestDb();
  const dbB = createTestDb();

  const a = createFilesService(dbA);
  const b = createFilesService(dbB);

  const created = a.createItem({ type: "file", name: "alpha.txt", parentId: 1, content: "hello" });
  const createTask = latestTaskByAction(a, "create");
  const createPacket = a.buildEncryptedSyncPacket(createTask.id);
  b.applyEncryptedSyncPacket(createPacket);

  let bFile = b.list("active", "").find((item) => item.name === "alpha.txt");
  assert.ok(bFile);
  assert.equal(bFile.content, "hello");

  a.renameItem(created.id, "beta.txt");
  const renameTask = latestTaskByAction(a, "rename");
  b.applyEncryptedSyncPacket(a.buildEncryptedSyncPacket(renameTask.id));

  bFile = b.list("active", "").find((item) => item.name === "beta.txt");
  assert.ok(bFile);

  a.setFavorite(created.id, true);
  const favoriteTask = latestTaskByAction(a, "favorite");
  b.applyEncryptedSyncPacket(a.buildEncryptedSyncPacket(favoriteTask.id));
  bFile = b.list("active", "").find((item) => item.name === "beta.txt");
  assert.equal(bFile.isFavorite, true);

  a.moveToTrash(created.id);
  const trashTask = latestTaskByAction(a, "trash");
  b.applyEncryptedSyncPacket(a.buildEncryptedSyncPacket(trashTask.id));
  bFile = b.list("trash", "").find((item) => item.name === "beta.txt");
  assert.ok(bFile);

  a.restore(created.id);
  const restoreTask = latestTaskByAction(a, "restore");
  b.applyEncryptedSyncPacket(a.buildEncryptedSyncPacket(restoreTask.id));
  bFile = b.list("active", "").find((item) => item.name === "beta.txt");
  assert.ok(bFile);

  a.hardDelete(created.id);
  const deleteTask = latestTaskByAction(a, "delete");
  b.applyEncryptedSyncPacket(a.buildEncryptedSyncPacket(deleteTask.id));
  bFile = b.list("all", "").find((item) => item.name === "beta.txt");
  assert.equal(bFile, undefined);

  dbA.close();
  dbB.close();
});

test("encrypted sync create produces conflict copy when local content diverges", () => {
  const dbA = createTestDb();
  const dbB = createTestDb();

  const a = createFilesService(dbA);
  const b = createFilesService(dbB);

  a.createItem({ type: "file", name: "notes.txt", parentId: 1, content: "from-a" });
  b.createItem({ type: "file", name: "notes.txt", parentId: 1, content: "from-b" });

  const createTask = latestTaskByAction(a, "create");
  const applyResult = b.applyEncryptedSyncPacket(a.buildEncryptedSyncPacket(createTask.id));

  assert.equal(applyResult.ok, true);
  assert.equal(applyResult.mode, "conflict-copy");

  const files = b.list("all", "notes").map((item) => item.name).sort();
  assert.equal(files.includes("notes.txt"), true);
  assert.equal(files.some((name) => name.startsWith("notes.conflict-")), true);

  dbA.close();
  dbB.close();
});

test("resolve conflict copy supports promote and discard strategies", () => {
  const db = createTestDb();
  const service = createFilesService(db);

  service.createItem({ type: "file", name: "notes.txt", parentId: 1, content: "base" });
  const conflict = service.createItem({
    type: "file",
    name: "notes.conflict-1.txt",
    parentId: 1,
    content: "remote-version"
  });

  const promoted = service.resolveConflictCopy(conflict.id, "promote");
  assert.equal(promoted.ok, true);
  assert.equal(promoted.mode, "promoted");
  assert.equal(promoted.baseName, "notes.txt");

  const baseAfterPromote = service.list("all", "notes.txt").find((item) => item.name === "notes.txt");
  assert.equal(baseAfterPromote.content, "remote-version");
  assert.equal(service.getOne(conflict.id), undefined);

  const conflict2 = service.createItem({
    type: "file",
    name: "notes.conflict-2.txt",
    parentId: 1,
    content: "throwaway"
  });

  const discarded = service.resolveConflictCopy(conflict2.id, "discard");
  assert.equal(discarded.ok, true);
  assert.equal(discarded.mode, "discarded");
  assert.equal(service.getOne(conflict2.id), undefined);

  const baseAfterDiscard = service.list("all", "notes.txt").find((item) => item.name === "notes.txt");
  assert.equal(baseAfterDiscard.content, "remote-version");

  db.close();
});

test("encrypted sync create packet is idempotent on duplicate delivery", () => {
  const dbA = createTestDb();
  const dbB = createTestDb();

  const a = createFilesService(dbA);
  const b = createFilesService(dbB);

  a.createItem({ type: "file", name: "retry.txt", parentId: 1, content: "payload-v1" });
  const createTask = latestTaskByAction(a, "create");
  const packet = a.buildEncryptedSyncPacket(createTask.id);

  const firstApply = b.applyEncryptedSyncPacket(packet);
  const secondApply = b.applyEncryptedSyncPacket(packet);

  assert.equal(firstApply.ok, true);
  assert.equal(secondApply.ok, true);

  const files = b.list("all", "retry.txt");
  assert.equal(files.length, 1);
  assert.equal(files[0].name, "retry.txt");
  assert.equal(files[0].content, "payload-v1");

  dbA.close();
  dbB.close();
});

test("encrypted sync packets apply move action for folders and files", () => {
  const dbA = createTestDb();
  const dbB = createTestDb();

  const a = createFilesService(dbA);
  const b = createFilesService(dbB);

  const folder = a.createItem({ type: "folder", name: "Archive", parentId: 1, content: "" });
  const folderCreateTask = taskByActionAndEntity(a, "create", folder.id);
  b.applyEncryptedSyncPacket(a.buildEncryptedSyncPacket(folderCreateTask.id));

  const file = a.createItem({ type: "file", name: "draft.txt", parentId: 1, content: "hello" });
  const fileCreateTask = taskByActionAndEntity(a, "create", file.id);
  b.applyEncryptedSyncPacket(a.buildEncryptedSyncPacket(fileCreateTask.id));

  a.moveItem(file.id, folder.id);
  const moveTask = taskByActionAndEntity(a, "move", file.id);
  const moveApplyResult = b.applyEncryptedSyncPacket(a.buildEncryptedSyncPacket(moveTask.id));

  assert.equal(moveApplyResult.ok, true);

  const bFolder = b.list("all", "Archive").find((item) => item.type === "folder" && item.name === "Archive");
  assert.ok(bFolder);

  const movedInTarget = b
    .list("all", "draft.txt")
    .find(
      (item) =>
        item.type === "file" &&
        item.name === "draft.txt" &&
        String(item.parentId) === String(bFolder.id)
    );

  assert.ok(movedInTarget);

  dbA.close();
  dbB.close();
});
