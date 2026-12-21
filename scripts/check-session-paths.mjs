import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "remote-path-test-"));
const original = fs.readdir;
try {
  process.env.CODEX_SESSIONS_DIR = root;
  const { findSessionFile } = await import(pathToFileURL(path.resolve(process.argv[2] || "dist-server/server/codexSessions.js")));
  const file = path.join(root, "first.jsonl");
  await fs.writeFile(file, "");
  let scans = 0;
  fs.readdir = async (...args) => {
    if (args[0] === root) scans++;
    return original(...args);
  };
  const batch = () => Promise.all(Array.from({ length: 30 }, () => findSessionFile("first")));
  assert.ok((await batch()).every(p => p === file));
  assert.equal(scans, 1);
  await batch();
  assert.equal(scans, 1);
  await fs.mkdir(path.join(root, "new"));
  const moved = path.join(root, "new", "first.jsonl");
  await fs.rename(file, moved);
  assert.equal(await findSessionFile("first"), moved);
  const added = path.join(root, "added.jsonl");
  await fs.writeFile(added, "");
  assert.equal(await findSessionFile("added"), added);
  assert.equal(scans, 3);
  console.log("PASS: shared cold scan, zero warm scans, move and new id");
} finally {
  fs.readdir = original;
  await fs.rm(root, { recursive: true, force: true });
}
