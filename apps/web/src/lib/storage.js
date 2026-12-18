import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

// Private local resume storage for development.
// The S3/R2 driver comes when the user adds S3_* keys (see docs/PHASE_1_SETUP.md).
// Keys are random and never built from the file name, so a key cannot escape the folder.

const KEY_RE = /^[a-f0-9-]{36}\/[a-f0-9]{32}\.pdf$/;
const USER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function baseDir() {
  const fromEnv = (process.env.RESUME_STORAGE_DIR ?? "").trim();
  if (fromEnv) return path.resolve(fromEnv);
  const cwd = process.cwd();
  if (path.basename(cwd) === "web") {
    return path.resolve(cwd, "..", "..", ".data", "resumes");
  }
  return path.resolve(cwd, ".data", "resumes");
}

export function isValidResumeKey(key) {
  return typeof key === "string" && KEY_RE.test(key);
}

export async function saveResume(userId, buffer) {
  const key = `${userId}/${crypto.randomBytes(16).toString("hex")}.pdf`;
  const full = path.join(baseDir(), key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, buffer, { mode: 0o600 });
  return key;
}

export async function deleteResume(key) {
  if (!isValidResumeKey(key)) return;
  await fs.rm(path.join(baseDir(), key), { force: true }).catch(() => {});
}

// Remove every resume file for one user (account delete). Best effort.
export async function deleteUserResumes(userId) {
  if (typeof userId !== "string" || !USER_ID_RE.test(userId)) return;
  await fs.rm(path.join(baseDir(), userId), { recursive: true, force: true }).catch(() => {});
}

export async function readResume(key) {
  if (!isValidResumeKey(key)) return null;
  try {
    return await fs.readFile(path.join(baseDir(), key));
  } catch {
    return null;
  }
}
