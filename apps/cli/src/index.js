#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { Command } = require("commander");
const {
  decryptPrivateKeyWithPassword,
  unwrapFileKeyForPrivateKey,
  wrapFileKeyForPublicKey
} = require("../../../packages/crypto/src");

const program = new Command();
const CM_DIR = ".codemate";
const CONFIG_FILE = "config.json";
const INDEX_FILE = "index.json";
const COMMITS_FILE = "commits.json";
const AUTH_PATH = path.join(os.homedir(), ".codemate-auth.json");
const DRIVE_PATH = path.join(os.homedir(), ".codemate-drive.json");

function nowIso() {
  return new Date().toISOString();
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function readJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}

function safeRepoName(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function currentAuth() {
  return readJson(AUTH_PATH, null);
}

function currentServerUrl() {
  return currentAuth()?.serverUrl || "https://server.codematedrive.website";
}

function currentToken() {
  return currentAuth()?.token || null;
}

async function apiRequest(pathname, method = "GET", body = null) {
  const token = currentToken();
  if (!token) {
    return null;
  }

  const baseUrl = currentServerUrl().replace(/\/$/, "");
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: body ? JSON.stringify(body) : undefined
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed: ${response.status}`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

function isNonFastForwardError(error) {
  if (!error) {
    return false;
  }
  if (error.status === 409) {
    return true;
  }
  return /non fast-forward/i.test(String(error.message || ""));
}

function printNonFastForwardHint(repoName, error) {
  const headHash = error?.payload?.headHash || null;
  const headPreview = headHash ? String(headHash).slice(0, 12) : "unknown";

  console.error(`Push rejected for repo ${repoName}: non fast-forward`);
  console.error(`Remote head: ${headPreview}`);
  console.error("Run `codemate pull` to fetch latest snapshot, resolve local divergence, then commit and push again.");
}

function parsePrivateKeyFile(filePath, password = null) {
  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) {
    throw new Error("Private key file is empty");
  }

  if (raw.startsWith("-----BEGIN")) {
    return raw;
  }

  let payload = null;
  try {
    payload = JSON.parse(raw);
  } catch (_error) {
    throw new Error("Private key file must be PEM or encrypted JSON payload");
  }

  if (!password) {
    throw new Error("Password is required to decrypt encrypted private key payload");
  }

  return decryptPrivateKeyWithPassword(payload, password);
}

function ensureReadableFile(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} does not exist: ${filePath}`);
  }
  const value = fs.readFileSync(filePath, "utf8").trim();
  if (!value) {
    throw new Error(`${label} is empty: ${filePath}`);
  }
  return value;
}

function extractFileIdsFromSnapshot(snapshot) {
  const files = snapshot?.files && typeof snapshot.files === "object" ? snapshot.files : {};
  return Object.keys(files);
}

async function buildRewrapItemsForRepo(repoName, fileIds, currentEmail, oldPrivateKeyPem, newPublicKeyPem) {
  const items = [];

  for (const fileIdRaw of fileIds) {
    const fileId = String(fileIdRaw || "").trim();
    if (!fileId) {
      continue;
    }

    const keysResponse = await apiRequest(
      `/repos/${repoName}/keys?fileId=${encodeURIComponent(fileId)}`,
      "GET"
    );

    const currentEnvelope = (keysResponse?.keys || []).find((row) => row.recipientEmail === currentEmail);
    if (!currentEnvelope?.wrappedFileKey) {
      continue;
    }

    const fileKey = unwrapFileKeyForPrivateKey(currentEnvelope.wrappedFileKey, oldPrivateKeyPem);
    const wrappedFileKey = wrapFileKeyForPublicKey(fileKey, newPublicKeyPem);

    items.push({
      fileId,
      recipientEmail: currentEmail,
      wrappedFileKey,
      algorithm: "RSA-OAEP-SHA256"
    });
  }

  return items;
}

async function performAllRepoRewrap({
  oldPrivateKeyPem,
  newPublicKeyPem,
  includeCollaboratorRepos = false
}) {
  const auth = currentAuth();
  if (!auth?.email) {
    throw new Error("Current auth email is missing. Login is required.");
  }

  const reposResponse = await apiRequest("/repos", "GET");
  if (!reposResponse?.repos) {
    throw new Error("Failed to load repositories for rewrap");
  }

  const repos = reposResponse.repos.filter((repo) =>
    includeCollaboratorRepos ? true : repo.role === "owner"
  );

  let totalRewrapped = 0;
  let reposTouched = 0;

  for (const repo of repos) {
    const snapshot = await apiRequest(`/repos/${repo.name}/snapshot`, "GET");
    const fileIds = extractFileIdsFromSnapshot(snapshot);
    if (fileIds.length === 0) {
      continue;
    }

    const items = await buildRewrapItemsForRepo(
      repo.name,
      fileIds,
      auth.email,
      oldPrivateKeyPem,
      newPublicKeyPem
    );

    if (items.length === 0) {
      continue;
    }

    await apiRequest(`/repos/${repo.name}/keys/bulk`, "POST", { items });
    reposTouched += 1;
    totalRewrapped += items.length;
  }

  return {
    reposScanned: repos.length,
    reposTouched,
    totalRewrapped
  };
}

async function rotateAccountKeysAndMaybeRewrap({
  publicKeyPath,
  encryptedPrivateKeyPath,
  autoRewrap = false,
  oldPrivateKeyPath = null,
  oldPrivateKeyPassword = null,
  includeCollaboratorRepos = false
}) {
  if (!fs.existsSync(publicKeyPath) || !fs.existsSync(encryptedPrivateKeyPath)) {
    throw new Error("Both --public-key-file and --encrypted-private-key-file must exist");
  }

  const publicKey = ensureReadableFile(publicKeyPath, "Public key file");
  const encryptedPrivateKey = ensureReadableFile(
    encryptedPrivateKeyPath,
    "Encrypted private key file"
  );

  const rotateResult = await apiRequest("/auth/keys/rotate", "POST", {
    publicKey,
    encryptedPrivateKey
  });

  if (!rotateResult) {
    throw new Error("Server mode login with token is required");
  }

  let rewrapSummary = null;
  if (autoRewrap) {
    if (!oldPrivateKeyPath) {
      throw new Error("--old-private-key-file is required with --auto-rewrap");
    }

    const oldPrivateKeyPem = parsePrivateKeyFile(oldPrivateKeyPath, oldPrivateKeyPassword || null);
    rewrapSummary = await performAllRepoRewrap({
      oldPrivateKeyPem,
      newPublicKeyPem: publicKey,
      includeCollaboratorRepos
    });
  }

  return {
    rotateResult,
    rewrapSummary
  };
}

function currentEmailOrDefault() {
  return currentAuth()?.email || `${os.userInfo().username}@local.codemate`;
}

function readDriveRegistry() {
  const value = readJson(DRIVE_PATH, null);
  if (!value || !Array.isArray(value.repos)) {
    return { repos: [] };
  }
  return value;
}

function writeDriveRegistry(value) {
  writeJson(DRIVE_PATH, value);
}

function findDriveRepo(name) {
  const needle = safeRepoName(name);
  const drive = readDriveRegistry();
  const repo = drive.repos.find((item) => item.name === needle);
  return { drive, repo, needle };
}

function findRepoRoot(startDir = process.cwd()) {
  let dir = startDir;
  while (true) {
    const marker = path.join(dir, CM_DIR);
    if (fs.existsSync(marker)) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
}

function repoPaths(repoRoot) {
  const cmPath = path.join(repoRoot, CM_DIR);
  return {
    cmPath,
    configPath: path.join(cmPath, CONFIG_FILE),
    indexPath: path.join(cmPath, INDEX_FILE),
    commitsPath: path.join(cmPath, COMMITS_FILE)
  };
}

function readRepoConfig(repoRoot) {
  const { configPath } = repoPaths(repoRoot);
  return readJson(configPath, {});
}

function localRepoName(repoRoot) {
  const config = readRepoConfig(repoRoot);
  return safeRepoName(config.repoName || path.basename(repoRoot));
}

function writeSnapshotToWorkingTree(repoRoot, filesMap, blobs) {
  const blobMap = new Map((blobs || []).map((item) => [item.blobHash, item.contentBase64]));

  const existing = walkFiles(repoRoot);
  const expected = new Set(Object.keys(filesMap || {}));

  for (const rel of existing) {
    if (!expected.has(rel)) {
      const abs = path.join(repoRoot, rel);
      if (fs.existsSync(abs)) {
        fs.unlinkSync(abs);
      }
    }
  }

  for (const [rel, blobHash] of Object.entries(filesMap || {})) {
    const contentBase64 = blobMap.get(blobHash);
    if (!contentBase64) {
      continue;
    }

    const abs = path.join(repoRoot, rel);
    ensureDir(path.dirname(abs));
    fs.writeFileSync(abs, Buffer.from(contentBase64, "base64"));
  }
}

function buildBlobsFromTracked(repoRoot, tracked) {
  const blobs = [];
  const seen = new Set();

  for (const [rel, expectedHash] of Object.entries(tracked || {})) {
    const abs = path.join(repoRoot, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      continue;
    }

    const content = fs.readFileSync(abs);
    const actualHash = hashContent(content);
    if (actualHash !== expectedHash) {
      continue;
    }

    if (!seen.has(actualHash)) {
      seen.add(actualHash);
      blobs.push({
        blobHash: actualHash,
        contentBase64: content.toString("base64")
      });
    }
  }

  return blobs;
}

function ensureCodemateRepo(repoRoot, repoName) {
  const { cmPath, configPath, indexPath, commitsPath } = repoPaths(repoRoot);

  ensureDir(cmPath);

  if (!fs.existsSync(configPath)) {
    writeJson(configPath, {
      repoName: repoName || path.basename(repoRoot),
      createdAt: nowIso()
    });
  }

  if (!fs.existsSync(indexPath)) {
    writeJson(indexPath, {
      tracked: {},
      staged: []
    });
  }

  if (!fs.existsSync(commitsPath)) {
    writeJson(commitsPath, []);
  }
}

function relPath(repoRoot, fullPath) {
  return path.relative(repoRoot, fullPath).replace(/\\/g, "/");
}

function shouldIgnore(rel) {
  if (!rel || rel.startsWith(CM_DIR + "/")) return true;
  if (rel === "node_modules" || rel.startsWith("node_modules/")) return true;
  if (rel === ".git" || rel.startsWith(".git/")) return true;
  return false;
}

function walkFiles(root) {
  const out = [];

  function walk(abs) {
    const entries = fs.readdirSync(abs, { withFileTypes: true });
    for (const entry of entries) {
      const nextAbs = path.join(abs, entry.name);
      const rel = relPath(root, nextAbs);
      if (shouldIgnore(rel)) {
        continue;
      }
      if (entry.isDirectory()) {
        walk(nextAbs);
      } else if (entry.isFile()) {
        out.push(rel);
      }
    }
  }

  walk(root);
  return out.sort();
}

function hashContent(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function hashFile(absPath) {
  return hashContent(fs.readFileSync(absPath));
}

function makeCommitHash(payload) {
  return hashContent(JSON.stringify(payload));
}

function requireRepoRoot() {
  const repoRoot = findRepoRoot();
  if (!repoRoot) {
    console.error("Not a codemate repository. Run codemate init first.");
    process.exit(1);
  }
  return repoRoot;
}

program
  .name("codemate")
  .description("CodeMate Drive CLI")
  .version("0.1.0");

program
  .command("init")
  .description("Initialize current directory as a CodeMate repository")
  .action(() => {
    const repoRoot = process.cwd();
    const repoName = safeRepoName(path.basename(repoRoot));
    ensureCodemateRepo(repoRoot, repoName);

    const drive = readDriveRegistry();
    if (!drive.repos.some((repo) => repo.name === repoName)) {
      drive.repos.push({
        name: repoName,
        ownerEmail: currentEmailOrDefault(),
        sharedWith: [],
        createdAt: nowIso(),
        updatedAt: nowIso()
      });
      writeDriveRegistry(drive);
    }

    console.log("Initialized CodeMate repository in", path.join(repoRoot, CM_DIR));
  });

program
  .command("create-repo")
  .description("Create repository in local CodeMate Drive registry")
  .argument("<name>", "repository name")
  .action(async (name) => {
    const repoName = safeRepoName(name);
    if (!repoName) {
      console.error("Repository name is required");
      process.exit(1);
    }

    try {
      const remote = await apiRequest("/repos", "POST", { name: repoName });
      if (remote?.repo) {
        console.log("Repository created on server:", remote.repo.name);
        return;
      }
    } catch (error) {
      console.log("Remote create failed, fallback to local registry:", error.message);
    }

    const drive = readDriveRegistry();
    if (drive.repos.some((repo) => repo.name === repoName)) {
      console.error("Repository already exists:", repoName);
      process.exit(1);
    }

    drive.repos.push({
      name: repoName,
      ownerEmail: currentEmailOrDefault(),
      sharedWith: [],
      createdAt: nowIso(),
      updatedAt: nowIso()
    });
    writeDriveRegistry(drive);
    console.log("Repository created in Drive:", repoName);
  });

program
  .command("list-repos")
  .description("List repositories from local CodeMate Drive registry")
  .action(async () => {
    try {
      const remote = await apiRequest("/repos", "GET");
      if (remote?.repos) {
        if (remote.repos.length === 0) {
          console.log("No repositories found");
          return;
        }

        for (const repo of remote.repos) {
          console.log(`${repo.name} (${repo.role}, owner: ${repo.ownerEmail})`);
        }
        return;
      }
    } catch (error) {
      console.log("Remote list failed, fallback to local registry:", error.message);
    }

    const drive = readDriveRegistry();
    if (drive.repos.length === 0) {
      console.log("No repositories found");
      return;
    }

    for (const repo of drive.repos) {
      const shared = repo.sharedWith?.length
        ? `shared with ${repo.sharedWith.length}`
        : "private";
      console.log(`${repo.name} (${shared})`);
    }
  });

program
  .command("share-repo")
  .description("Share repository with another user email")
  .argument("<name>", "repository name")
  .argument("<email>", "recipient email")
  .action(async (name, email) => {
    if (!/.+@.+\..+/.test(String(email || ""))) {
      console.error("Invalid email format");
      process.exit(1);
    }

    const repoName = safeRepoName(name);

    try {
      const remote = await apiRequest("/repos/share", "POST", {
        name: repoName,
        email
      });
      if (remote?.ok) {
        console.log(`Repository ${repoName} shared on server with ${email}`);
        if (remote.targetPublicKey) {
          console.log("Target public key received; encrypt file keys and upload via repo-keys-put.");
        }
        return;
      }
    } catch (error) {
      console.log("Remote share failed, fallback to local registry:", error.message);
    }

    const { drive, repo, needle } = findDriveRepo(name);
    if (!repo) {
      console.error("Repository not found:", needle);
      process.exit(1);
    }

    repo.sharedWith = Array.isArray(repo.sharedWith) ? repo.sharedWith : [];
    if (!repo.sharedWith.includes(email)) {
      repo.sharedWith.push(email);
      repo.updatedAt = nowIso();
      writeDriveRegistry(drive);
    }

    console.log(`Repository ${repo.name} shared with ${email}`);
  });

program
  .command("repo-members")
  .description("List repository members and their public keys")
  .argument("<name>", "repository name")
  .action(async (name) => {
    const repoName = safeRepoName(name);
    if (!repoName) {
      console.error("Repository name is required");
      process.exit(1);
    }

    try {
      const remote = await apiRequest(`/repos/${repoName}/members`, "GET");
      const members = remote?.members || [];
      if (members.length === 0) {
        console.log("No members found");
        return;
      }

      for (const member of members) {
        const keyPreview = member.publicKey
          ? `${member.publicKey.slice(0, 30)}...`
          : "no-key";
        console.log(`${member.email} (${member.role}) ${keyPreview}`);
      }
      return;
    } catch (error) {
      console.error("repo-members requires server mode login:", error.message);
      process.exit(1);
    }
  });

program
  .command("repo-keys-put")
  .description("Upload wrapped file keys for repository members")
  .argument("<name>", "repository name")
  .argument("<itemsFile>", "path to JSON file with items[]")
  .action(async (name, itemsFile) => {
    const repoName = safeRepoName(name);
    const absItems = path.resolve(process.cwd(), String(itemsFile || ""));

    if (!repoName || !fs.existsSync(absItems)) {
      console.error("Valid repo name and items JSON file are required");
      process.exit(1);
    }

    const payload = readJson(absItems, null);
    if (!payload || !Array.isArray(payload.items) || payload.items.length === 0) {
      console.error("itemsFile must contain { items: [...] }");
      process.exit(1);
    }

    try {
      const remote = await apiRequest(`/repos/${repoName}/keys/bulk`, "POST", payload);
      console.log(`Uploaded ${remote.written || 0} wrapped keys for ${repoName}`);
      return;
    } catch (error) {
      console.error("repo-keys-put requires server mode login:", error.message);
      process.exit(1);
    }
  });

program
  .command("repo-keys-get")
  .description("Fetch wrapped file key for current user")
  .argument("<name>", "repository name")
  .requiredOption("--file <fileId>", "file identifier")
  .action(async (name, options) => {
    const repoName = safeRepoName(name);
    const fileId = String(options.file || "").trim();

    if (!repoName || !fileId) {
      console.error("Repository name and --file are required");
      process.exit(1);
    }

    try {
      const remote = await apiRequest(
        `/repos/${repoName}/keys?fileId=${encodeURIComponent(fileId)}`,
        "GET"
      );
      const keys = remote?.keys || [];
      if (keys.length === 0) {
        console.log("No wrapped key found for current user and file");
        return;
      }

      for (const key of keys) {
        console.log(`${key.fileId} ${key.algorithm} ${key.updatedAt}`);
      }
      return;
    } catch (error) {
      console.error("repo-keys-get requires server mode login:", error.message);
      process.exit(1);
    }
  });

program
  .command("clone")
  .description("Clone repository into current directory")
  .argument("<name>", "repository name")
  .argument("[folder]", "target folder name")
  .action(async (name, folder) => {
    const repoName = safeRepoName(name);
    let repo = null;
    let needle = repoName;

    try {
      const remote = await apiRequest("/repos", "GET");
      repo = (remote?.repos || []).find((item) => item.name === repoName) || null;
    } catch (_error) {
      // fallback to local registry below
    }

    if (!repo) {
      const local = findDriveRepo(name);
      repo = local.repo;
      needle = local.needle;
    }

    if (!repo) {
      console.error("Repository not found:", needle);
      process.exit(1);
    }

    const targetName = folder ? String(folder).trim() : repo.name;
    if (!targetName) {
      console.error("Target folder is required");
      process.exit(1);
    }

    const targetPath = path.resolve(process.cwd(), targetName);
    if (fs.existsSync(targetPath)) {
      const entries = fs.readdirSync(targetPath);
      if (entries.length > 0) {
        console.error("Target folder is not empty:", targetPath);
        process.exit(1);
      }
    } else {
      ensureDir(targetPath);
    }

    ensureCodemateRepo(targetPath, repo.name);
    const { configPath } = repoPaths(targetPath);
    const config = readJson(configPath, {});
    config.remote = {
      name: repo.name,
      ownerEmail: repo.ownerEmail || currentEmailOrDefault(),
      serverUrl: currentServerUrl()
    };
    config.clonedAt = nowIso();
    writeJson(configPath, config);

    try {
      const remoteSnapshot = await apiRequest(`/repos/${repo.name}/snapshot`, "GET");
      if (remoteSnapshot?.files) {
        writeSnapshotToWorkingTree(targetPath, remoteSnapshot.files, remoteSnapshot.blobs || []);

        const { indexPath, commitsPath } = repoPaths(targetPath);
        const index = readJson(indexPath, { tracked: {}, staged: [] });
        index.tracked = { ...(remoteSnapshot.files || {}) };
        index.staged = [];
        writeJson(indexPath, index);

        if (remoteSnapshot.hash) {
          const commits = readJson(commitsPath, []);
          if (!commits.some((c) => c.hash === remoteSnapshot.hash)) {
            commits.push({
              hash: remoteSnapshot.hash,
              parent: null,
              author: "remote",
              timestamp: nowIso(),
              message: "Cloned snapshot",
              files: { ...(remoteSnapshot.files || {}) }
            });
            writeJson(commitsPath, commits);
          }
        }
      }
    } catch (_error) {
      const readmePath = path.join(targetPath, "README.md");
      if (!fs.existsSync(readmePath)) {
        fs.writeFileSync(
          readmePath,
          `# ${repo.name}\n\nCloned from local CodeMate Drive registry.\n`,
          "utf8"
        );
      }
    }

    console.log("Repository cloned into", targetPath);
  });

program
  .command("status")
  .description("Show repository file status")
  .action(() => {
    const repoRoot = requireRepoRoot();
    const { indexPath } = repoPaths(repoRoot);
    const index = readJson(indexPath, { tracked: {}, staged: [] });

    const files = walkFiles(repoRoot);
    const tracked = index.tracked || {};
    const staged = new Set(index.staged || []);

    const added = [];
    const modified = [];
    const deleted = [];

    for (const file of files) {
      const hash = hashFile(path.join(repoRoot, file));
      if (!tracked[file]) {
        added.push(file);
      } else if (tracked[file] !== hash) {
        modified.push(file);
      }
    }

    for (const file of Object.keys(tracked)) {
      if (!files.includes(file)) {
        deleted.push(file);
      }
    }

    console.log("Repository status:\n");
    console.log("Staged:", staged.size ? Array.from(staged).join(", ") : "none");
    console.log("Added:", added.length ? added.join(", ") : "none");
    console.log("Modified:", modified.length ? modified.join(", ") : "none");
    console.log("Deleted:", deleted.length ? deleted.join(", ") : "none");
  });

program
  .command("add")
  .description("Stage files for next commit")
  .argument("<file>", "file path or . for all changed files")
  .action((fileArg) => {
    const repoRoot = requireRepoRoot();
    const { indexPath } = repoPaths(repoRoot);
    const index = readJson(indexPath, { tracked: {}, staged: [] });

    let next = [];
    if (fileArg === ".") {
      next = walkFiles(repoRoot);
    } else {
      const abs = path.resolve(process.cwd(), fileArg);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        console.error("File not found:", fileArg);
        process.exit(1);
      }
      const rel = relPath(repoRoot, abs);
      if (shouldIgnore(rel)) {
        console.error("Cannot add ignored path:", rel);
        process.exit(1);
      }
      next = [rel];
    }

    const staged = new Set(index.staged || []);
    for (const rel of next) staged.add(rel);

    index.staged = Array.from(staged).sort();
    writeJson(indexPath, index);

    console.log("Staged", next.length, "file(s)");
  });

program
  .command("commit")
  .description("Create a commit from staged files")
  .requiredOption("-m, --message <message>", "commit message")
  .action((options) => {
    const repoRoot = requireRepoRoot();
    const { indexPath, commitsPath } = repoPaths(repoRoot);
    const index = readJson(indexPath, { tracked: {}, staged: [] });
    const commits = readJson(commitsPath, []);

    if (!index.staged || index.staged.length === 0) {
      console.error("Nothing staged. Use codemate add first.");
      process.exit(1);
    }

    const tracked = { ...(index.tracked || {}) };
    for (const rel of index.staged) {
      const abs = path.join(repoRoot, rel);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        tracked[rel] = hashFile(abs);
      } else {
        delete tracked[rel];
      }
    }

    const parent = commits.length ? commits[commits.length - 1].hash : null;
    const payload = {
      parent,
      author: os.userInfo().username,
      timestamp: nowIso(),
      message: options.message,
      files: tracked
    };

    const commit = {
      hash: makeCommitHash(payload),
      ...payload
    };

    commits.push(commit);
    index.tracked = tracked;
    index.staged = [];

    writeJson(commitsPath, commits);
    writeJson(indexPath, index);

    console.log("Committed", commit.hash.slice(0, 12), "-", options.message);
  });

program
  .command("log")
  .description("Show commit history")
  .action(() => {
    const repoRoot = requireRepoRoot();
    const { commitsPath } = repoPaths(repoRoot);
    const commits = readJson(commitsPath, []);

    if (commits.length === 0) {
      console.log("No commits yet");
      return;
    }

    for (let i = commits.length - 1; i >= 0; i -= 1) {
      const c = commits[i];
      console.log(`${c.hash.slice(0, 12)} ${c.timestamp} ${c.author}`);
      console.log(`    ${c.message}`);
    }
  });

program
  .command("login")
  .description("Store local auth context for CLI")
  .requiredOption("--email <email>", "user email")
  .option("--token <token>", "JWT access token for server API")
  .option("--server <url>", "server URL", "https://server.codematedrive.website")
  .action((options) => {
    writeJson(AUTH_PATH, {
      email: options.email,
      token: options.token || null,
      serverUrl: options.server,
      updatedAt: nowIso()
    });
    console.log("Logged in as", options.email, options.token ? "(server mode)" : "(local mode)");
  });

program
  .command("logout")
  .description("Clear local auth context")
  .action(() => {
    if (fs.existsSync(AUTH_PATH)) {
      fs.unlinkSync(AUTH_PATH);
    }
    console.log("Logged out");
  });

program
  .command("whoami")
  .description("Show current CLI user")
  .action(() => {
    const auth = readJson(AUTH_PATH, null);
    if (!auth?.email) {
      console.log("Not logged in");
      return;
    }
    console.log(auth.email);
  });

program
  .command("rotate-keys")
  .description("Rotate account keypair on server and invalidate refresh sessions")
  .requiredOption("--public-key-file <path>", "path to next public key file")
  .requiredOption("--encrypted-private-key-file <path>", "path to encrypted private key file")
  .option("--auto-rewrap", "rewrap owner repo envelopes right after rotation")
  .option("--old-private-key-file <path>", "previous private key PEM or encrypted payload for rewrap")
  .option("--old-private-key-password <password>", "password for encrypted previous private key payload")
  .option("--include-collaborator-repos", "also rewrap envelopes in collaborator repos")
  .action(async (options) => {
    try {
      const { rotateResult, rewrapSummary } = await rotateAccountKeysAndMaybeRewrap({
        publicKeyPath: path.resolve(process.cwd(), String(options.publicKeyFile || "")),
        encryptedPrivateKeyPath: path.resolve(
          process.cwd(),
          String(options.encryptedPrivateKeyFile || "")
        ),
        autoRewrap: Boolean(options.autoRewrap),
        oldPrivateKeyPath: options.oldPrivateKeyFile
          ? path.resolve(process.cwd(), String(options.oldPrivateKeyFile || ""))
          : null,
        oldPrivateKeyPassword: options.oldPrivateKeyPassword || null,
        includeCollaboratorRepos: Boolean(options.includeCollaboratorRepos)
      });

      console.log(`Keys rotated. New keyVersion=${rotateResult.keyVersion}`);
      if (rotateResult.requiresFileKeyRewrap) {
        console.log("Next step: rewrap repository file keys and upload envelopes via repo-keys-put.");
      }

      if (rewrapSummary) {
        console.log(
          `Auto rewrap completed: repos scanned=${rewrapSummary.reposScanned}, repos updated=${rewrapSummary.reposTouched}, envelopes=${rewrapSummary.totalRewrapped}`
        );
      }
    } catch (error) {
      console.error("rotate-keys failed:", error.message);
      process.exit(1);
    }
  });

program
  .command("revoke-device")
  .description("Revoke a device with optional atomic key rotation")
  .requiredOption("--device <deviceId>", "device identifier")
  .option("--rotate", "rotate account keys as part of revoke")
  .option("--public-key-file <path>", "next public key file (required with --rotate)")
  .option("--encrypted-private-key-file <path>", "next encrypted private key file (required with --rotate)")
  .option("--auto-rewrap", "rewrap owner repo envelopes after successful rotate")
  .option("--old-private-key-file <path>", "previous private key PEM or encrypted payload for rewrap")
  .option("--old-private-key-password <password>", "password for encrypted previous private key payload")
  .action(async (options) => {
    const payload = { deviceId: String(options.device || "").trim() };
    if (!payload.deviceId) {
      console.error("--device is required");
      process.exit(1);
    }

    if (options.rotate) {
      const publicKeyPath = path.resolve(process.cwd(), String(options.publicKeyFile || ""));
      const encryptedPrivateKeyPath = path.resolve(
        process.cwd(),
        String(options.encryptedPrivateKeyFile || "")
      );

      if (!fs.existsSync(publicKeyPath) || !fs.existsSync(encryptedPrivateKeyPath)) {
        console.error("--public-key-file and --encrypted-private-key-file are required with --rotate");
        process.exit(1);
      }

      payload.rotateKeys = {
        publicKey: ensureReadableFile(publicKeyPath, "Public key file"),
        encryptedPrivateKey: ensureReadableFile(encryptedPrivateKeyPath, "Encrypted private key file")
      };
    }

    try {
      const result = await apiRequest("/auth/devices/revoke", "POST", payload);
      if (!result) {
        console.error("revoke-device requires server mode login with token");
        process.exit(1);
      }

      console.log(`Device revoked: ${result.deviceId}`);
      if (result.rotatedKeys) {
        console.log(`Keys rotated with revoke. New keyVersion=${result.keyVersion}`);
        console.log("Next step: run rewrap-repo-keys for each repo and upload updated envelopes.");

        if (options.autoRewrap) {
          if (!options.oldPrivateKeyFile) {
            console.error("--old-private-key-file is required with --auto-rewrap");
            process.exit(1);
          }

          const oldPrivateKeyPath = path.resolve(process.cwd(), String(options.oldPrivateKeyFile || ""));
          const oldPrivateKeyPem = parsePrivateKeyFile(
            oldPrivateKeyPath,
            options.oldPrivateKeyPassword || null
          );

          const summary = await performAllRepoRewrap({
            oldPrivateKeyPem,
            newPublicKeyPem: payload.rotateKeys.publicKey,
            includeCollaboratorRepos: false
          });

          console.log(
            `Auto rewrap completed: repos scanned=${summary.reposScanned}, repos updated=${summary.reposTouched}, envelopes=${summary.totalRewrapped}`
          );
        }
      }
    } catch (error) {
      console.error("revoke-device failed:", error.message);
      process.exit(1);
    }
  });

program
  .command("add-device")
  .description("Orchestrate key rotation + envelope rewrap when onboarding a new device")
  .requiredOption("--device <deviceId>", "newly added device identifier")
  .requiredOption("--public-key-file <path>", "next public key file for account rotation")
  .requiredOption(
    "--encrypted-private-key-file <path>",
    "next encrypted private key file for account rotation"
  )
  .requiredOption("--old-private-key-file <path>", "previous private key PEM or encrypted payload")
  .option("--old-private-key-password <password>", "password for encrypted previous private key payload")
  .option("--include-collaborator-repos", "also rewrap envelopes in collaborator repos")
  .action(async (options) => {
    const targetDeviceId = String(options.device || "").trim();
    if (!targetDeviceId) {
      console.error("--device is required");
      process.exit(1);
    }

    try {
      const devicesResult = await apiRequest("/auth/devices", "GET");
      const devices = Array.isArray(devicesResult?.devices) ? devicesResult.devices : [];
      const target = devices.find((item) => String(item.deviceId || "") === targetDeviceId);

      if (!target) {
        console.error(`Device not found: ${targetDeviceId}`);
        process.exit(1);
      }

      if (target.revoked) {
        console.error(`Device is revoked and cannot be onboarded: ${targetDeviceId}`);
        process.exit(1);
      }

      if (!target.publicKey) {
        console.error(
          "Selected device has no public key. Re-login on that device with a client that sends devicePublicKey."
        );
        process.exit(1);
      }

      const { rotateResult, rewrapSummary } = await rotateAccountKeysAndMaybeRewrap({
        publicKeyPath: path.resolve(process.cwd(), String(options.publicKeyFile || "")),
        encryptedPrivateKeyPath: path.resolve(
          process.cwd(),
          String(options.encryptedPrivateKeyFile || "")
        ),
        autoRewrap: true,
        oldPrivateKeyPath: path.resolve(process.cwd(), String(options.oldPrivateKeyFile || "")),
        oldPrivateKeyPassword: options.oldPrivateKeyPassword || null,
        includeCollaboratorRepos: Boolean(options.includeCollaboratorRepos)
      });

      console.log(`Device onboarding rotation complete for ${targetDeviceId}. keyVersion=${rotateResult.keyVersion}`);
      if (rewrapSummary) {
        console.log(
          `Envelope rewrap completed: repos scanned=${rewrapSummary.reposScanned}, repos updated=${rewrapSummary.reposTouched}, envelopes=${rewrapSummary.totalRewrapped}`
        );
      }
      console.log("Next step: sign in on the new device again so it receives refreshed auth session tokens.");
    } catch (error) {
      console.error("add-device failed:", error.message);
      process.exit(1);
    }
  });

program
  .command("rewrap-repo-keys")
  .description("Rewrap current-user file envelopes for a repository after key rotation")
  .argument("<name>", "repository name")
  .requiredOption("--file-ids-file <path>", "JSON file with { fileIds: [] } or [ ... ]")
  .requiredOption("--old-private-key-file <path>", "old private key PEM or encrypted payload")
  .requiredOption("--new-public-key-file <path>", "new public key PEM")
  .option("--old-private-key-password <password>", "password for encrypted old private key payload")
  .action(async (name, options) => {
    const repoName = safeRepoName(name);
    const email = currentAuth()?.email;
    if (!repoName || !email) {
      console.error("rewrap-repo-keys requires server mode login and a valid repo name");
      process.exit(1);
    }

    const fileIdsPath = path.resolve(process.cwd(), String(options.fileIdsFile || ""));
    const oldPrivateKeyPath = path.resolve(process.cwd(), String(options.oldPrivateKeyFile || ""));
    const newPublicKeyPath = path.resolve(process.cwd(), String(options.newPublicKeyFile || ""));

    if (!fs.existsSync(fileIdsPath) || !fs.existsSync(oldPrivateKeyPath) || !fs.existsSync(newPublicKeyPath)) {
      console.error("--file-ids-file, --old-private-key-file and --new-public-key-file must exist");
      process.exit(1);
    }

    const fileIdsRaw = readJson(fileIdsPath, null);
    const fileIds = Array.isArray(fileIdsRaw)
      ? fileIdsRaw
      : Array.isArray(fileIdsRaw?.fileIds)
        ? fileIdsRaw.fileIds
        : [];

    if (fileIds.length === 0) {
      console.error("file ids payload must be non-empty");
      process.exit(1);
    }

    const oldPrivateKeyPem = parsePrivateKeyFile(oldPrivateKeyPath, options.oldPrivateKeyPassword || null);
    const newPublicKeyPem = ensureReadableFile(newPublicKeyPath, "New public key file");
    if (!newPublicKeyPem) {
      console.error("new public key file is empty");
      process.exit(1);
    }

    const items = await buildRewrapItemsForRepo(
      repoName,
      fileIds,
      email,
      oldPrivateKeyPem,
      newPublicKeyPem
    );

    if (items.length === 0) {
      console.log("No envelopes were rewrapped (missing keys for current user or empty file ids)");
      return;
    }

    const result = await apiRequest(`/repos/${repoName}/keys/bulk`, "POST", { items });
    if (!result) {
      console.error("rewrap-repo-keys requires server mode login with token");
      process.exit(1);
    }

    console.log(`Rewrapped envelopes uploaded: ${result.written || 0}`);
  });

program
  .command("rewrap-all-repos")
  .description("Rewrap current-user envelopes across all accessible repos")
  .requiredOption("--old-private-key-file <path>", "old private key PEM or encrypted payload")
  .requiredOption("--new-public-key-file <path>", "new public key PEM")
  .option("--old-private-key-password <password>", "password for encrypted old private key payload")
  .option("--include-collaborator-repos", "also scan collaborator repos")
  .action(async (options) => {
    const oldPrivateKeyPath = path.resolve(process.cwd(), String(options.oldPrivateKeyFile || ""));
    const newPublicKeyPath = path.resolve(process.cwd(), String(options.newPublicKeyFile || ""));

    try {
      const oldPrivateKeyPem = parsePrivateKeyFile(
        oldPrivateKeyPath,
        options.oldPrivateKeyPassword || null
      );
      const newPublicKeyPem = ensureReadableFile(newPublicKeyPath, "New public key file");

      const summary = await performAllRepoRewrap({
        oldPrivateKeyPem,
        newPublicKeyPem,
        includeCollaboratorRepos: Boolean(options.includeCollaboratorRepos)
      });

      console.log(
        `All-repo rewrap completed: repos scanned=${summary.reposScanned}, repos updated=${summary.reposTouched}, envelopes=${summary.totalRewrapped}`
      );
    } catch (error) {
      console.error("rewrap-all-repos failed:", error.message);
      process.exit(1);
    }
  });

program
  .command("push")
  .description("Push local commits and file blobs to server")
  .action(async () => {
    const repoRoot = requireRepoRoot();
    const repoName = localRepoName(repoRoot);
    const { commitsPath, indexPath } = repoPaths(repoRoot);
    const commits = readJson(commitsPath, []);

    if (!commits.length) {
      console.log("No commits to push");
      return;
    }

    const head = commits[commits.length - 1];
    const index = readJson(indexPath, { tracked: {}, staged: [] });
    const tracked = head.files || index.tracked || {};
    const blobs = buildBlobsFromTracked(repoRoot, tracked);

    try {
      const remote = await apiRequest(`/repos/${repoName}/push`, "POST", {
        commits,
        blobs,
        headHash: head.hash
      });

      if (!remote) {
        console.error("push requires server mode login with token");
        process.exit(1);
      }

      console.log(
        `Pushed commits=${remote.writtenCommits || 0}, blobs=${remote.writtenBlobs || 0}, head=${remote.headHash || "n/a"}`
      );
    } catch (error) {
      if (isNonFastForwardError(error)) {
        printNonFastForwardHint(repoName, error);
        process.exit(1);
      }
      console.error("Push failed:", error.message);
      process.exit(1);
    }
  });

program
  .command("pull")
  .description("Pull commits and latest snapshot from server")
  .action(async () => {
    const repoRoot = requireRepoRoot();
    const repoName = localRepoName(repoRoot);
    const { commitsPath, indexPath } = repoPaths(repoRoot);
    const localCommits = readJson(commitsPath, []);
    const since = localCommits.length ? localCommits[localCommits.length - 1].hash : "";

    try {
      const remote = await apiRequest(
        `/repos/${repoName}/pull?since=${encodeURIComponent(since)}&includeBlobs=1`,
        "GET"
      );

      if (!remote) {
        console.error("pull requires server mode login with token");
        process.exit(1);
      }

      const nextCommits = [...localCommits];
      for (const commit of remote.commits || []) {
        if (!nextCommits.some((c) => c.hash === commit.hash)) {
          nextCommits.push(commit);
        }
      }

      writeJson(commitsPath, nextCommits);

      if (remote.headFiles) {
        writeSnapshotToWorkingTree(repoRoot, remote.headFiles, remote.blobs || []);
        const index = readJson(indexPath, { tracked: {}, staged: [] });
        index.tracked = { ...remote.headFiles };
        index.staged = [];
        writeJson(indexPath, index);
      }

      console.log(
        `Pulled commits=${(remote.commits || []).length}, head=${remote.headHash || "n/a"}`
      );
    } catch (error) {
      console.error("Pull failed:", error.message);
      process.exit(1);
    }
  });

program
  .command("sync")
  .description("Sync by running push then pull")
  .action(async () => {
    const repoRoot = requireRepoRoot();
    const repoName = localRepoName(repoRoot);
    const { commitsPath, indexPath } = repoPaths(repoRoot);
    const commits = readJson(commitsPath, []);

    try {
      if (commits.length > 0) {
        const head = commits[commits.length - 1];
        const index = readJson(indexPath, { tracked: {}, staged: [] });
        const tracked = head.files || index.tracked || {};
        const blobs = buildBlobsFromTracked(repoRoot, tracked);
        try {
          await apiRequest(`/repos/${repoName}/push`, "POST", {
            commits,
            blobs,
            headHash: head.hash
          });
        } catch (error) {
          if (!isNonFastForwardError(error)) {
            throw error;
          }

          printNonFastForwardHint(repoName, error);
          console.log("Fetching latest remote state via pull...");
        }
      }

      const localCommits = readJson(commitsPath, []);
      const since = localCommits.length ? localCommits[localCommits.length - 1].hash : "";
      const remote = await apiRequest(
        `/repos/${repoName}/pull?since=${encodeURIComponent(since)}&includeBlobs=1`,
        "GET"
      );

      if (!remote) {
        console.error("sync requires server mode login with token");
        process.exit(1);
      }

      const nextCommits = [...localCommits];
      for (const commit of remote.commits || []) {
        if (!nextCommits.some((c) => c.hash === commit.hash)) {
          nextCommits.push(commit);
        }
      }
      writeJson(commitsPath, nextCommits);

      if (remote.headFiles) {
        writeSnapshotToWorkingTree(repoRoot, remote.headFiles, remote.blobs || []);
        const index = readJson(indexPath, { tracked: {}, staged: [] });
        index.tracked = { ...remote.headFiles };
        index.staged = [];
        writeJson(indexPath, index);
      }

      console.log("Sync completed");
    } catch (error) {
      console.error("Sync failed:", error.message);
      process.exit(1);
    }
  });

program.parse(process.argv);
