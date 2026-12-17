import IORedis from "ioredis";
import { Queue } from "bullmq";
import { SEND_MAX_ATTEMPTS, SEND_QUEUE_NAME } from "@coldfire/core";

// Redis queue producer for the web app. The web app adds jobs only; it never sends mail.

const globalForQueue = globalThis;

function getQueue(redisUrl) {
  const cached = globalForQueue.__coldfireSendQueue;
  if (cached && cached.url === redisUrl && cached.connection.status !== "end") {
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
    if (globalForQueue.__coldfireSendQueue?.connection === connection) {
      globalForQueue.__coldfireSendQueue = null;
    }
  });

  const queue = new Queue(SEND_QUEUE_NAME, { connection });
  globalForQueue.__coldfireSendQueue = { url: redisUrl, queue, connection };
  return queue;
}

// Add one send job per message. Job id is the message id, so one message = one job.
export async function enqueueSendJobs(redisUrl, messageIds) {
  if (!redisUrl) {
    throw new Error("REDIS_URL is missing.");
  }
  const queue = getQueue(redisUrl);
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
