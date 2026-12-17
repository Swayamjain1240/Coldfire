import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import IORedis from "ioredis";
import { DelayedError, Worker } from "bullmq";
import { prisma } from "@coldfire/db";
import { SEND_QUEUE_NAME, retryDelayMs } from "@coldfire/core";
import { createMailerFromConfig } from "@coldfire/mailer";
import { getWorkerEnv } from "./env.js";
import { createSendProcessor } from "./processor.js";

// Coldfire worker. Phase 4: send queue worker with safety limits in test mode.

function log(entry) {
  console.log(JSON.stringify(entry));
}

async function main() {
  try {
    loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));
  } catch {
    // No .env file: use process env.
  }

  const env = getWorkerEnv();
  const mailer = createMailerFromConfig({
    mailTransport: env.mailTransport,
    resendApiKey: env.resendApiKey,
    outboxDir: env.outboxDir,
  });

  const connection = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
  connection.on("error", (error) => {
    log({
      ts: new Date().toISOString(),
      level: "error",
      event: "redis_error",
      code: error?.code ?? "unknown",
    });
  });

  const { processSendJob } = createSendProcessor({
    prisma,
    redis: connection,
    mailer,
    env,
    logger: log,
  });

  const worker = new Worker(
    SEND_QUEUE_NAME,
    async (job, token) => {
      const result = await processSendJob(job);
      if (result.action === "delayed") {
        await job.moveToDelayed(Date.now() + result.delayMs, token);
        throw new DelayedError();
      }
      if (result.action === "retry") {
        throw new Error("Mail provider soft error. Retry with backoff.");
      }
      return result;
    },
    {
      connection,
      concurrency: 1,
      settings: { backoffStrategy: (attemptsMade) => retryDelayMs(attemptsMade) },
    },
  );

  worker.on("completed", (job, result) => {
    log({
      ts: new Date().toISOString(),
      level: "info",
      event: "job_completed",
      jobId: job?.id ?? null,
      action: result?.action ?? null,
      reason: result?.reason ?? null,
    });
  });
  worker.on("failed", (job, error) => {
    log({
      ts: new Date().toISOString(),
      level: "error",
      event: "job_failed",
      jobId: job?.id ?? null,
      error: error?.name ?? "Error",
    });
  });
  worker.on("error", (error) => {
    log({
      ts: new Date().toISOString(),
      level: "error",
      event: "worker_error",
      error: error?.name ?? "Error",
    });
  });

  log({
    ts: new Date().toISOString(),
    level: "info",
    event: "worker_ready",
    queue: SEND_QUEUE_NAME,
    testMode: env.testMode,
    transport: env.mailTransport,
  });

  let closing = false;
  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    log({ ts: new Date().toISOString(), level: "info", event: "worker_stopping", signal });
    try {
      await worker.close();
      await connection.quit();
      await prisma.$disconnect();
    } catch {
      // Best effort on shutdown.
    }
    process.exit(0);
  }
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      event: "worker_start_failed",
      message: error?.message ?? "Unknown error",
    }),
  );
  process.exit(1);
});
