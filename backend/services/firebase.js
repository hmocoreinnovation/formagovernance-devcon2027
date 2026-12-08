// backend/services/firebase.js
// Clean local JSON-file persistence adapter replacing private Firestore credentials
// so the real Core Innovation Hub routes run locally out-of-the-box.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORE_DIR = path.resolve(__dirname, "../../.local-store");

function ensureStore() {
  if (!fs.existsSync(STORE_DIR)) fs.mkdirSync(STORE_DIR, { recursive: true });
}

function readJson(name, fallback) {
  ensureStore();
  const fp = path.join(STORE_DIR, `${name}.json`);
  if (!fs.existsSync(fp)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(fp, "utf-8"));
  } catch {
    return fallback;
  }
}

function writeJson(name, data) {
  ensureStore();
  const fp = path.join(STORE_DIR, `${name}.json`);
  fs.writeFileSync(fp, JSON.stringify(data, null, 2), "utf-8");
}

// Minimal Firestore-like object for route compatibility
export const db = {
  _local: true,
  storeDir: STORE_DIR,
};

export async function saveAccUsersDirectoryToFirestore(usersMap) {
  writeJson("acc_users_directory", usersMap || {});
  return true;
}

export async function loadAccUsersDirectoryFromFirestore() {
  return readJson("acc_users_directory", {});
}

export async function loadHistoricalRemovedUsersFromFirestore() {
  return readJson("historical_removed_users", {});
}

export async function saveHistoricalRemovedUsersToFirestore(usersMap) {
  const existing = readJson("historical_removed_users", {});
  writeJson("historical_removed_users", { ...existing, ...(usersMap || {}) });
  return true;
}

export async function loadBim360HubActivityLogsFromFirestore() {
  return readJson("bim360_hub_activity_logs", []);
}

export async function saveBim360HubActivityLogsToFirestore(logs) {
  writeJson("bim360_hub_activity_logs", logs || []);
  return true;
}

export async function getAllUserPermissions() {
  return readJson("user_permissions", {});
}

export async function recordGovernanceAuditEvent(event) {
  const events = readJson("governance_audit_events", []);
  events.push({ ...event, recordedAt: new Date().toISOString() });
  writeJson("governance_audit_events", events);
  return true;
}

export async function getUserGovernanceAndTelemetryProfile(emailOrId) {
  const perms = readJson("user_permissions", {});
  return perms[emailOrId] || { email: emailOrId, role: "member", interactions: 0 };
}
