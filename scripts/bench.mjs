#!/usr/bin/env node
// Local latency and throughput benchmark. Real measurements only, no fake numbers.
// Measures three real endpoints against a running local server:
//   1. GET /api/health                          (web + Postgres ping)
//   2. GET /api/auth/me                         (session cookie + DB lookup)
//   3. GET /api/campaigns/[id]/contacts?limit=50 (owned campaign page with 200 contacts)
// Usage:
//   npm start                 # in one terminal (or npm run dev)
//   npm run bench             # in a second terminal
//   npm run bench -- --json   # print JSON only
// Needs: running web app on APP_URL (default http://127.0.0.1:3000) and test mode.
// Creates one fake bench user with fake contacts, then deletes it. No mail is sent.

import os from "node:os";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { prisma } from "@coldfire/db";

try {
  loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch {
  // No .env file: use process env.
}

const BASE = process.env.APP_URL || "http://127.0.0.1:3000";
// BENCH_ORIGIN overrides the Origin header (for a local production build with an https APP_URL).
const ORIGIN = process.env.BENCH_ORIGIN || BASE;
const JSON_ONLY = process.argv.includes("--json");
const stamp = Date.now();
const email = `bench-${stamp}@example.com`;
const password = `benchpass${stamp}`;
const contactDomainTag = `-${stamp}@bench.example`;
const CONTACT_COUNT = 200;

const jar = new Map();
function saveCookies(response) {
  const list = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  for (const item of list) {
    const pair = item.split(";")[0];
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}
function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}
function csrf() {
  return jar.get("coldfire_csrf") ?? "";
}
async function request(path, { method = "GET", body, headers = {} } = {}) {
  const init = {
    method,
    redirect: "manual",
    headers: { Origin: ORIGIN, ...headers },
  };
  if (jar.size > 0) init.headers.Cookie = cookieHeader();
  if (method !== "GET") {
    init.headers["X-CSRF-Token"] = csrf();
    if (body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
  }
  const response = await fetch(`${BASE}${path}`, init);
  saveCookies(response);
  return response;
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p) => {
    if (sorted.length === 0) return 0;
    const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, index)];
  };
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  return {
    count: sorted.length,
    mean: sum / sorted.length,
    min: sorted[0],
    p50: at(50),
    p95: at(95),
    p99: at(99),
    max: sorted[sorted.length - 1],
  };
}

async function measure(name, path, { requests, concurrency, cookies = true }) {
  // Warm up the route so compile time and cold caches do not skew the numbers.
  const warm = await fetch(`${BASE}${path}`, {
    headers: cookies ? { Cookie: cookieHeader() } : {},
  });
  await warm.arrayBuffer();

  const latencies = [];
  let errors = 0;
  let next = 0;
  const startedAt = performance.now();

  async function worker() {
    while (next < requests) {
      const index = next;
      next += 1;
      const t0 = performance.now();
      const response = await fetch(`${BASE}${path}`, {
        headers: cookies ? { Cookie: cookieHeader() } : {},
      });
      await response.arrayBuffer();
      const dt = performance.now() - t0;
      if (!response.ok) errors += 1;
      else latencies.push(dt);
      if (index === 0 && !response.ok) {
        throw new Error(`Benchmark target ${path} returned HTTP ${response.status}.`);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedMs = performance.now() - startedAt;
  const s = stats(latencies);
  return {
    name,
    path,
    requests,
    concurrency,
    errors,
    ok: latencies.length,
    rps: latencies.length / (elapsedMs / 1000),
    elapsedMs,
    latencyMs: {
      mean: Number(s.mean.toFixed(2)),
      min: Number(s.min.toFixed(2)),
      p50: Number(s.p50.toFixed(2)),
      p95: Number(s.p95.toFixed(2)),
      p99: Number(s.p99.toFixed(2)),
      max: Number(s.max.toFixed(2)),
    },
  };
}

async function setup() {
  const health = await fetch(`${BASE}/api/health`);
  if (!health.ok) throw new Error(`Server is not ready at ${BASE} (health ${health.status}). Run npm start first.`);
  saveCookies(health);

  const home = await request("/");
  if (!home.ok) throw new Error(`Could not load home page (${home.status}).`);
  await home.arrayBuffer();

  const signup = await request("/api/auth/signup", {
    method: "POST",
    body: { name: "Bench User", email, password },
  });
  if (signup.status !== 201) {
    throw new Error(`Bench signup failed with HTTP ${signup.status}. Check that test mode and the database are ready.`);
  }

  const created = await request("/api/campaigns", {
    method: "POST",
    body: { name: `Bench ${stamp}` },
  });
  const createdJson = await created.json();
  const campaignId = createdJson?.data?.campaign?.id ?? createdJson?.data?.id ?? createdJson?.id;
  if (created.status !== 201 || !campaignId) {
    throw new Error(`Bench campaign create failed with HTTP ${created.status}.`);
  }

  const lines = [];
  for (let i = 0; i < CONTACT_COUNT; i += 1) {
    lines.push(`bench${i}-${stamp}@bench.example, Bench Person ${i}`);
  }
  const imported = await request(`/api/campaigns/${campaignId}/import`, {
    method: "POST",
    body: { text: lines.join("\n") },
  });
  if (imported.status !== 200) {
    throw new Error(`Bench contact import failed with HTTP ${imported.status}.`);
  }
  const importedJson = await imported.json();
  const accepted = importedJson?.data?.report?.accepted ?? importedJson?.data?.accepted ?? 0;
  if (accepted !== CONTACT_COUNT) {
    throw new Error(`Bench import accepted ${accepted} of ${CONTACT_COUNT} contacts.`);
  }
  return { campaignId };
}

async function cleanup() {
  try {
    const response = await request("/api/account", {
      method: "DELETE",
      body: { confirm: "DELETE", password },
    });
    await response.arrayBuffer().catch(() => {});
  } catch {
    // Best effort: cleanup below still removes test rows.
  }
  try {
    await prisma.doNotContact.deleteMany({
      where: { OR: [{ email }, { email: { endsWith: contactDomainTag } }] },
    });
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (user) await prisma.user.delete({ where: { id: user.id } });
  } catch {
    // Best effort cleanup.
  }
  await prisma.$disconnect().catch(() => {});
}

let results = [];
try {
  const { campaignId } = await setup();
  results = [
    await measure("health (DB ping)", "/api/health", { requests: 100, concurrency: 5, cookies: false }),
    await measure("auth me (session + DB)", "/api/auth/me", { requests: 100, concurrency: 5 }),
    await measure(
      `contacts page (${CONTACT_COUNT} contacts, limit 50)`,
      `/api/campaigns/${campaignId}/contacts?limit=50`,
      { requests: 300, concurrency: 10 },
    ),
  ];
} finally {
  await cleanup();
}

const report = {
  date: new Date().toISOString(),
  base: BASE,
  node: process.version,
  platform: `${os.type()} ${os.release()}`,
  cpus: os.cpus().length,
  cpuModel: os.cpus()[0]?.model ?? "unknown",
  totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
  testMode: process.env.MAIL_TEST_MODE === "true",
  results,
};

if (JSON_ONLY) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`Coldfire benchmark  ${report.date}`);
  console.log(`Host: ${report.cpuModel}, ${report.cpus} CPUs, Node ${report.node}, ${report.platform}`);
  console.log("");
  console.log("Endpoint                                    reqs  errors   req/s      p50 ms   p95 ms   p99 ms   max ms");
  for (const r of results) {
    const label = r.name.padEnd(42);
    const nums = [
      String(r.requests).padStart(5),
      String(r.errors).padStart(7),
      r.rps.toFixed(1).padStart(8),
      String(r.latencyMs.p50).padStart(9),
      String(r.latencyMs.p95).padStart(8),
      String(r.latencyMs.p99).padStart(8),
      String(r.latencyMs.max).padStart(8),
    ];
    console.log(`${label} ${nums.join(" ")}`);
  }
  console.log("");
  console.log("Local development server on 127.0.0.1. Results vary by machine and load.");
}
if (results.some((r) => r.errors > 0)) process.exitCode = 1;
