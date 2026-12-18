#!/usr/bin/env node
// One command to start Coldfire locally: Docker services, database migrations,
// the web dev server and the worker. Press Ctrl+C to stop both processes.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWin = process.platform === "win32";
const envFile = path.join(root, ".env");
const WEB_URL = "http://127.0.0.1:3000";

if (!existsSync(envFile)) {
  console.error("Missing .env file. Copy .env.example to .env and fill SESSION_SECRET and ENCRYPTION_KEY.");
  process.exit(1);
}
process.loadEnvFile(envFile);

function runStep(label, command, args, failMessage) {
  console.log(`\n> ${label}`);
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: isWin,
    env: process.env,
  });
  if (result.error || result.status !== 0) {
    console.error(failMessage);
    process.exit(1);
  }
}

// 1. Local Postgres and Redis.
runStep(
  "Starting Postgres and Redis (Docker)",
  "docker",
  ["compose", "up", "-d", "--wait"],
  "Could not start Docker services. Start Docker Desktop and run npm start again.",
);

// 2. Database migrations and Prisma client.
runStep(
  "Applying database migrations",
  "npx",
  ["prisma", "migrate", "deploy", "--schema", "packages/db/prisma/schema.prisma"],
  "Database migration failed. Check DATABASE_URL in .env and the Postgres container.",
);
runStep(
  "Generating Prisma client",
  "npm",
  ["run", "db:generate"],
  "Prisma client generation failed.",
);

// 3. Check the web port before starting.
let portBusy = false;
try {
  const res = await fetch(`${WEB_URL}/api/health`, { signal: AbortSignal.timeout(1000) });
  portBusy = res.status > 0;
} catch {
  portBusy = false;
}
if (portBusy) {
  console.error(`Port 3000 is already in use (${WEB_URL}). Stop the running server and try again.`);
  process.exit(1);
}

// 4. Start the web server and the worker together.
console.log("\n> Starting web server and worker");
console.log(`  Web app: ${WEB_URL}  (test mode mail still goes to TEST_INBOX)`);
console.log("  Press Ctrl+C to stop.\n");

const children = [];
let stopping = false;

function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child || child.exitCode !== null || !child.pid) continue;
    if (isWin) {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", shell: true });
    } else {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        // already gone
      }
    }
  }
  setTimeout(() => process.exit(code), 300);
}

function startChild(name, args) {
  const child = spawn("npm", args, {
    cwd: root,
    stdio: "inherit",
    shell: isWin,
    detached: !isWin,
    env: process.env,
  });
  child.on("error", (error) => {
    console.error(`Failed to start ${name}: ${error.message}`);
    stopAll(1);
  });
  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.error(`\n${name} stopped (code ${code ?? "null"}, signal ${signal ?? "none"}).`);
    stopAll(code === 0 ? 1 : (code ?? 1));
  });
  children.push(child);
}

process.on("SIGINT", () => {
  console.log("\nStopping Coldfire...");
  stopAll(0);
});
process.on("SIGTERM", () => stopAll(0));

startChild("web", ["run", "dev", "--workspace", "@coldfire/web"]);
startChild("worker", ["run", "worker"]);

// 5. Tell the user as soon as the web server answers.
for (let i = 0; i < 60 && !stopping; i += 1) {
  try {
    const res = await fetch(`${WEB_URL}/api/health`, { signal: AbortSignal.timeout(1000) });
    if (res.ok) {
      console.log(`\nColdfire is ready at ${WEB_URL}\n`);
      break;
    }
  } catch {
    // not ready yet
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
