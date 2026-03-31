const assert = require("node:assert/strict");
const test = require("node:test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const cliPath = path.resolve(__dirname, "../apps/cli/src/index.js");

function runCli(args, cwd) {
    return execFileSync(process.execPath, [cliPath, ...args], {
        cwd,
        encoding: "utf8"
    });
}

test("CLI init + add + commit + log flow", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "codemate-cli-test-"));

    fs.writeFileSync(path.join(tempDir, "hello.txt"), "hello", "utf8");

    const initOut = runCli(["init"], tempDir);
    assert.match(initOut, /Initialized CodeMate repository/i);

    const addOut = runCli(["add", "."], tempDir);
    assert.match(addOut, /Staged/i);

    const commitOut = runCli(["commit", "-m", "first commit"], tempDir);
    assert.match(commitOut, /Committed/i);

    const logOut = runCli(["log"], tempDir);
    assert.match(logOut, /first commit/i);
});
