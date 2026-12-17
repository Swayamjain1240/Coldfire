import IORedis from "ioredis";
import { Queue } from "bullmq";
import {
  GENERATE_QUEUE_NAME,
  SEND_MAX_ATTEMPTS,
  SEND_QUEUE_NAME,
} from "@coldfire/core";

// Redis queue producer for the web app. The web app adds jobs only; it never sends mail
// and never calls the AI provider.

const globalForQueue = globalThis;

function getQueue(redisUrl, queueName) {
  const cacheKey = `${queueName}|${redisUrl}`;
  const cached = globalForQueue.__coldfireQueues?.get(cacheKey);
  if (cached && (cached.connection.status === "ready" || cached.connection.status === "wait" || cached.connection.status === "connecting")) {
    return cached.queue;
  }

  const connection = new IORedis(redisUrl, {
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    // Stop retrying fast when Redis is down, so the API can return 503.
    retryStrategy: (times) => (times > 2 ? null : 200),
  });
  connection.on("error", () => {});
  connection.on("end", () => {
    globalForQueue.__coldfireQueues?.delete(cacheKey);
  });

  const queue = new Queue(queueName, { connection });
  if (!globalForQueue.__coldfireQueues) {
    globalForQueue.__coldfireQueues = new Map();
  }
  globalForQueue.__coldfireQueues.set(cacheKey, { queue, connection });
  return queue;
}

// Add one send job per message. Job id is the message id, so one message = one job.
export async function enqueueSendJobs(redisUrl, messageIds) {
  if (!redisUrl) {
    throw new Error("REDIS_URL is missing.");
  }
  const queue = getQueue(redisUrl, SEND_QUEUE_NAME);
  let added = 0;
  for (const messageId of messageIds) {
    await queue.add(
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
    added += 1;
  }
  return added;
}

// Add one AI draft job per contact. One contact = one new draft job.
// BullMQ 6 job ids must not contain ':'. Regenerate jobs get a time suffix.
export async function enqueueGenerateJobs(redisUrl, jobs) {
  if (!redisUrl) {
    throw new Error("REDIS_URL is missing.");
  }
  const queue = getQueue(redisUrl, GENERATE_QUEUE_NAME);
  let added = 0;
  for (const job of jobs) {
    const jobId = job.messageId
      ? `regen-${job.messageId}-${Date.now()}`
      : `gen-${job.campaignId}-${job.contactId}`;
    await queue.add(
      "generate",
      {
        campaignId: job.campaignId,
        contactId: job.contactId,
        ...(job.messageId ? { messageId: job.messageId } : {}),
      },
      {
        jobId,
        attempts: 1,
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 1000 },
      },
    );
    added += 1;
  }
  return added;
}
