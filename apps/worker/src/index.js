import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import IORedis from "ioredis";
import { DelayedError, Queue, Worker } from "bullmq";
import { prisma } from "@coldfire/db";
import {
  FOLLOWUP_QUEUE_NAME,
  GENERATE_QUEUE_NAME,
  SEND_MAX_ATTEMPTS,
  SEND_QUEUE_NAME,
  retryDelayMs,
} from "@coldfire/core";
import { createWriterFromConfig } from "@coldfire/ai";
import { createMailerFromConfig } from "@coldfire/mailer";
import { getWorkerEnv } from "./env.js";
import { createGenerateProcessor } from "./generate-processor.js";
import { createSendProcessor } from "./processor.js";
import { createFollowUpProcessor } from "./followup-processor.js";
import { createImapClientFromConfig } from "./imap.js";
import { createReplyPoller } from "./reply-poller.js";

// Coldfire worker. Send queue (safety limits), AI draft queue, follow-up queue and
// the IMAP reply poller (only when IMAP_HOST, IMAP_USER and IMAP_PASSWORD are set).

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
  const writer = createWriterFromConfig({
    aiProvider: env.aiProvider,
    aiApiKey: env.aiApiKey,
    aiModel: env.aiModel,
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

  const sendQueue = new Queue(SEND_QUEUE_NAME, { connection });
  const followUpQueue = new Queue(FOLLOWUP_QUEUE_NAME, { connection });

  const { processSendJob } = createSendProcessor({
    prisma,
    redis: connection,
    mailer,
    env,
    logger: log,
    enqueueFollowUp: async (messageId, delayMs) => {
      await followUpQueue.add(
        "followup",
        { messageId },
        {
          jobId: `followup-${messageId}`,
          delay: Math.max(0, Number(delayMs) || 0),
          attempts: 2,
          removeOnComplete: { count: 1000 },
          removeOnFail: { count: 1000 },
        },
      );
    },
  });
  const { processGenerateJob } = createGenerateProcessor({ prisma, writer, logger: log });
  const { processFollowUpJob } = createFollowUpProcessor({
    prisma,
    logger: log,
    enqueueSend: async (messageId) => {
      await sendQueue.add(
        "send",
        { messageId },
        {
          jobId: messageId,
          attempts: SEND_MAX_ATTEMPTS,
          backoff: { type: "coldfire" },
          removeOnComplete: { count: 1000 },
          removeOnFail: { count: 5000 },
        },
      );
    },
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

  const generateWorker = new Worker(
    GENERATE_QUEUE_NAME,
    async (job) => processGenerateJob(job),
    { connection, concurrency: 2 },
  );
  generateWorker.on("completed", (job, result) => {
    log({
      ts: new Date().toISOString(),
      level: "info",
      event: "generate_completed",
      jobId: job?.id ?? null,
      action: result?.action ?? null,
      reason: result?.reason ?? null,
    });
  });
  generateWorker.on("failed", (job, error) => {
    log({
      ts: new Date().toISOString(),
      level: "error",
      event: "generate_failed",
      jobId: job?.id ?? null,
      error: error?.name ?? "Error",
    });
  });
  generateWorker.on("error", (error) => {
    log({
      ts: new Date().toISOString(),
      level: "error",
      event: "generate_worker_error",
      error: error?.name ?? "Error",
    });
  });

  const followUpWorker = new Worker(
    FOLLOWUP_QUEUE_NAME,
    async (job) => processFollowUpJob(job),
    { connection, concurrency: 1 },
  );
  followUpWorker.on("completed", (job, result) => {
    log({
      ts: new Date().toISOString(),
      level: "info",
      event: "followup_completed",
      jobId: job?.id ?? null,
      action: result?.action ?? null,
      reason: result?.reason ?? null,
    });
  });
  followUpWorker.on("failed", (job, error) => {
    log({
      ts: new Date().toISOString(),
      level: "error",
      event: "followup_failed",
      jobId: job?.id ?? null,
      error: error?.name ?? "Error",
    });
  });
  followUpWorker.on("error", (error) => {
    log({
      ts: new Date().toISOString(),
      level: "error",
      event: "followup_worker_error",
      error: error?.name ?? "Error",
    });
  });

  // Reply polling is off while IMAP_* is empty. No external IMAP call is made.
  let replyPoller = null;
  let imapClient = null;
  if (env.imapEnabled) {
    imapClient = createImapClientFromConfig({
      host: env.imapHost,
      port: env.imapPort,
      user: env.imapUser,
      password: env.imapPassword,
    });
    replyPoller = createReplyPoller({
      prisma,
      imapClient,
      imapUser: env.imapUser,
      logger: log,
    });
    replyPoller.start();
  } else {
    log({ ts: new Date().toISOString(), level: "info", event: "imap_disabled" });
  }

  log({
    ts: new Date().toISOString(),
    level: "info",
    event: "worker_ready",
    queue: SEND_QUEUE_NAME,
    generateQueue: GENERATE_QUEUE_NAME,
    followupQueue: FOLLOWUP_QUEUE_NAME,
    testMode: env.testMode,
    transport: env.mailTransport,
    aiWriter: writer.name,
    aiMode: env.aiMode,
    imap: env.imapEnabled ? "enabled" : "disabled",
  });

  let closing = false;
  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    log({ ts: new Date().toISOString(), level: "info", event: "worker_stopping", signal });
    try {
      replyPoller?.stop();
      await imapClient?.close?.();
      await followUpWorker.close();
      await generateWorker.close();
      await worker.close();
      await followUpQueue.close();
      await sendQueue.close();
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
