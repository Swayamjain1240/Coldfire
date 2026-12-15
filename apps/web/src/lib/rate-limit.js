import crypto from "node:crypto";
import Redis from "ioredis";
import { AppError, ERROR_CODES } from "@coldfire/core";

// Fixed-window rate limiter. Uses Redis when reachable.
// Dev: falls back to an in-memory map for one process.
// Production: fails closed (503) if Redis is down, so limits cannot be bypassed.

const memory = new Map();
let redisClient = null;
let lastRedisUrl = null;
let redisUnavailableUntil = 0;

export function hashKey(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 24);
}

export function getClientIp(request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0].trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip");
  if (realIp) return realIp.trim().slice(0, 64);
  return "unknown";
}

async function getRedis(url) {
  if (!url || Date.now() < redisUnavailableUntil) return null;
  try {
    if (!redisClient || lastRedisUrl !== url || redisClient.status === "end") {
      redisClient = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 1500,
      });
      redisClient.on("error", () => {});
      lastRedisUrl = url;
    }
    if (redisClient.status === "wait") await redisClient.connect();
    if (redisClient.status !== "ready") return null;
    return redisClient;
  } catch {
    redisUnavailableUntil = Date.now() + 15000;
    return null;
  }
}

function buildResult(count, limit, retryAfterSeconds) {
  return {
    allowed: count <= limit,
    limit,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds: Math.max(1, retryAfterSeconds),
  };
}

export async function rateLimit({ key, limit, windowSeconds }) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const bucketId = Math.floor(nowSeconds / windowSeconds);
  const bucketKey = `rl:${key}:${bucketId}`;
  const retryAfterSeconds = (bucketId + 1) * windowSeconds - nowSeconds;

  const client = await getRedis((process.env.REDIS_URL ?? "").trim());
  if (client) {
    try {
      const count = await client.incr(bucketKey);
      if (count === 1) await client.expire(bucketKey, windowSeconds + 5);
      return buildResult(count, limit, retryAfterSeconds);
    } catch {
      redisUnavailableUntil = Date.now() + 15000;
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, "Service is busy. Try again in a moment.");
  }

  // Dev fallback only.
  const resetAt = (bucketId + 1) * windowSeconds * 1000;
  const entry = memory.get(bucketKey);
  let count;
  if (!entry || entry.resetAt <= Date.now()) {
    memory.set(bucketKey, { count: 1, resetAt });
    count = 1;
  } else {
    entry.count += 1;
    count = entry.count;
  }
  if (memory.size > 5000) {
    for (const [k, v] of memory) {
      if (v.resetAt <= Date.now()) memory.delete(k);
    }
  }
  return buildResult(count, limit, retryAfterSeconds);
}

export function rateLimitHeaders(result) {
  return {
    "Retry-After": String(result.retryAfterSeconds),
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
  };
}
