import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  saveAccUsersDirectoryToFirestore,
  loadAccUsersDirectoryFromFirestore,
  saveHistoricalRemovedUsersToFirestore,
  loadHistoricalRemovedUsersFromFirestore,
  recordGovernanceAuditEvent,
} from "../backend/services/firebase.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

test("real production bulk.js and executive.js files are present and sanitized", () => {
  const bulk = fs.readFileSync(path.join(repoRoot, "backend/routes/bulk.js"), "utf-8");
  const exec = fs.readFileSync(path.join(repoRoot, "backend/routes/executive.js"), "utf-8");

  assert.match(bulk, /ASSIGNABLE_MODULES/);
  assert.match(bulk, /data-connector\/v1/);
  assert.match(exec, /createRemovedAwareActorResolver/);
  assert.match(exec, /construction\/issues\/v1/);
  assert.match(exec, /process\.env\.ACC_ACCOUNT_ID/);
  assert.doesNotMatch(bulk, /github_pat_|ghp_|@hermosillo\.com/i);
  assert.doesNotMatch(exec, /github_pat_|ghp_|@hermosillo\.com/i);
});

test("local governance persistence adapter round-trips directory and historical identities", async () => {
  await saveAccUsersDirectoryToFirestore({
    "USR-001": { name: "Alex Rivera", email: "alex@example.com", status: "active" },
  });
  const dir = await loadAccUsersDirectoryFromFirestore();
  assert.equal(dir["USR-001"].name, "Alex Rivera");

  await saveHistoricalRemovedUsersToFirestore({
    "USR-OLD": { name: "Former Coordinator", status: "historical" },
  });
  const hist = await loadHistoricalRemovedUsersFromFirestore();
  assert.equal(hist["USR-OLD"].name, "Former Coordinator");

  const ok = await recordGovernanceAuditEvent({ action: "bulk_audit_test", projects: 267 });
  assert.equal(ok, true);
});
