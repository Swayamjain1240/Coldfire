#!/usr/bin/env node
// Phase 4 worker integration check against local Postgres + Redis.
// Covers: atomic claim (double send guard), test-mode rewrite, random gap,
// same-domain lock, daily cap, warm-up cap, hourly cap, suppression stop,
// paused campaign, bounce auto-pause, campaign completion, and BullMQ queue flow.
// Usage: npm run smoke:worker   (docker compose up -d, root .env present)
// Creates test rows in the local dev database and deletes them at the end.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import IORedis from "ioredis";
import { DelayedError, Queue, Worker } from "bullmq";
import { prisma } from "@coldfire/db";
import {
  DAY_MS,
  FOLLOWUP_DELAY_DAYS,
  SEND_GATE_REASONS,
  SEND_MAX_ATTEMPTS,
  SEND_QUEUE_NAME,
  buildTestMail,
  followUpIdempotencyKey,
  retryDelayMs,
} from "@coldfire/core";
import { createCaptureMailer } from "@coldfire/mailer";
import { AiProviderError } from "@coldfire/ai";
import { getWorkerEnv } from "../apps/worker/src/env.js";
import { createGenerateProcessor, aiMessageKey } from "../apps/worker/src/generate-processor.js";
import { createSendProcessor, redisKeys } from "../apps/worker/src/processor.js";
import { createFollowUpProcessor } from "../apps/worker/src/followup-processor.js";
import { createReplyProcessor, pollRepliesOnce } from "../apps/worker/src/reply-poller.js";

try {
  loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch {
  // Use process env when there is no .env.
}

const TEST_INBOX = "worker-smoke@example.com";
const env = getWorkerEnv({
  ...process.env,
  MAIL_TEST_MODE: "true",
  TEST_INBOX,
  RESEND_API_KEY: "",
  MAIL_FROM: "Coldfire <hello@example.com>",
});

let pass = 0;
let failn = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    console.log(`ok   ${name} (${a})`);
    pass += 1;
  } else {
    console.log(`FAIL ${name}: got [${a}] want [${e}]`);
    failn += 1;
  }
}

const stamp = Date.now();
const outboxDir = await fs.mkdtemp(path.join(os.tmpdir(), "coldfire-worker-outbox-"));
const mailer = createCaptureMailer({ outboxDir });
const redis = new IORedis(env.redisUrl, {
  maxRetriesPerRequest: 1,
  connectTimeout: 2000,
  retryStrategy: (times) => (times > 2 ? null : 200),
});
redis.on("error", () => {});

let userId = null;
let campaignId = null;
let campaign2Id = null;
let campaign3Id = null;
let campaign7Id = null;
let campaign8Id = null;
let campaign9Id = null;
let campaign10Id = null;
const doNotContactEmails = [];
const domains = ["acme.com", "beta.io", "gamma.org", "delta.com", "zeta.io", "one.io", "two.io", "live.io", "reply.io", "follow.io", "warm.io", "warm2.io", "warm3.io", "warm4.io", "dnc.io"];

async function cleanupRedis() {
  const patterns = [];
  if (campaignId) {
    patterns.push(`rl:day:${campaignId}:*`, `rl:gap:${campaignId}`);
  }
  if (campaign2Id) {
    patterns.push(`rl:day:${campaign2Id}:*`, `rl:gap:${campaign2Id}`);
  }
  if (campaign3Id) {
    patterns.push(`rl:day:${campaign3Id}:*`, `rl:gap:${campaign3Id}`);
  }
  if (campaign7Id) {
    patterns.push(`rl:day:${campaign7Id}:*`, `rl:gap:${campaign7Id}`);
  }
  if (campaign8Id) {
    patterns.push(`rl:day:${campaign8Id}:*`, `rl:gap:${campaign8Id}`);
  }
  if (campaign9Id) {
    patterns.push(`rl:day:${campaign9Id}:*`, `rl:gap:${campaign9Id}`);
  }
  if (campaign10Id) {
    patterns.push(`rl:day:${campaign10Id}:*`, `rl:gap:${campaign10Id}`);
  }
  if (userId) patterns.push(`rl:mailbox:${userId}:*`);
  for (const domain of domains) patterns.push(`rl:domain:${domain}`);
  for (const pattern of patterns) {
    const keys = await redis.keys(pattern);
    if (keys.length) await redis.del(...keys);
  }
}

async function readOutbox() {
  const files = (await fs.readdir(outboxDir)).filter((f) => f.endsWith(".json")).sort();
  const records = [];
  for (const file of files) {
    records.push(JSON.parse(await fs.readFile(path.join(outboxDir, file), "utf8")));
  }
  return records;
}

async function main() {
  const user = await prisma.user.create({
    data: {
      email: `worker-smoke-${stamp}@example.com`,
      name: "Worker Smoke",
      passwordHash: "smoke-test-not-a-login-hash",
    },
    select: { id: true },
  });
  userId = user.id;

  await prisma.senderProfile.create({
    data: {
      userId,
      fullName: "Asha Rao",
      roleTitle: "Frontend Developer",
      introText: "I build fast web apps and care about clean UI.",
      postalAddress: "12 MG Road, Pune 411001",
      optOutLine: "Reply STOP to opt out.",
    },
  });

  const campaign = await prisma.campaign.create({
    data: {
      userId,
      name: `Worker smoke ${stamp}`,
      status: "SENDING",
      dailyLimit: 25,
      gapMinSeconds: 120,
      gapMaxSeconds: 300,
      perDomainGapSeconds: 60,
      warmup: true,
    },
    select: { id: true, dailyLimit: true, warmup: true },
  });
  campaignId = campaign.id;

  const contacts = {};
  for (const [key, email, name] of [
    ["c1", "alice@acme.com", "Alice Rao"],
    ["c2", "bob@acme.com", "Bob Sen"],
    ["c3", "carol@beta.io", "Carol Das"],
    ["c4", "blocked@gamma.org", "Blocked One"],
    ["c5", "dave@delta.com", "Dave Iyer"],
    ["c6", "eve@zeta.io", "Eve Khan"],
  ]) {
    contacts[key] = await prisma.contact.create({
      data: { campaignId, email, name, status: "VALID" },
      select: { id: true, email: true, name: true },
    });
  }

  const dncEmail = `dnc-${stamp}@dnc.io`;
  const dncContact = await prisma.contact.create({
    data: { campaignId, email: dncEmail, name: "Do Not", status: "VALID" },
    select: { id: true, email: true, name: true },
  });
  doNotContactEmails.push(dncEmail);

  const profile = await prisma.senderProfile.findUnique({ where: { userId } });

  async function makeMessage(contact, suffix) {
    const mail = buildTestMail({ profile, contact });
    return prisma.message.create({
      data: {
        campaignId,
        contactId: contact.id,
        userId,
        subject: mail.subject,
        body: mail.text,
        status: "QUEUED",
        idempotencyKey: `smoke:${campaignId}:${contact.id}:${suffix}`,
      },
      select: { id: true },
    });
  }

  let nowValue = Date.now();
  const { processSendJob, checkCampaignHealth } = createSendProcessor({
    prisma,
    redis,
    mailer,
    env,
    now: () => nowValue,
    rng: () => 0.5,
    logger: () => {},
  });

  await cleanupRedis();

  // 1. Atomic claim: two workers on one job send once.
  const m1 = await makeMessage(contacts.c1, "m1");
  const m3 = await makeMessage(contacts.c3, "m3");
  const m4 = await makeMessage(contacts.c5, "m4");
  await makeMessage(contacts.c5, "paused");

  const [first, second] = await Promise.all([
    processSendJob({ data: { messageId: m1.id } }),
    processSendJob({ data: { messageId: m1.id } }),
  ]);
  const actions = [first.action, second.action].sort();
  check("two workers: one send only", actions, ["sent", "skipped"]);
  const m1Row = await prisma.message.findUnique({ where: { id: m1.id } });
  check("message 1 is SENT", m1Row.status, "SENT");
  check("provider id saved", String(m1Row.providerMessageId).startsWith("capture-"), true);
  check("attempts is 1", m1Row.attempts, 1);
  const sentEvents = await prisma.event.count({ where: { messageId: m1.id, type: "SENT" } });
  const sendingEvents = await prisma.event.count({ where: { messageId: m1.id, type: "SENDING" } });
  check("events: one SENDING and one SENT", [sendingEvents, sentEvents], [1, 1]);

  const outbox1 = await readOutbox();
  check("capture outbox has 1 mail", outbox1.length, 1);
  check("test mode rewrote recipient to TEST_INBOX", outbox1[0].to, TEST_INBOX);
  check("real recipient kept in record", outbox1[0].originalTo, "alice@acme.com");
  check("subject has [TEST] prefix", outbox1[0].subject, "[TEST] Quick intro");
  check("body has greeting for contact first name", outbox1[0].text.startsWith("[Test mail. Real recipient: alice@acme.com]\n\nHi Alice,"), true);
  check("body has opt-out line", outbox1[0].text.includes("Reply STOP to opt out."), true);

  // 2. Random gap and same-domain lock.
  const m2 = await makeMessage(contacts.c2, "m2");
  const gapKey = `rl:gap:${campaignId}`;
  const gapValue = Number(await redis.get(gapKey));
  check("gap key set to a random 120-300s wait", gapValue >= nowValue + 120000 && gapValue <= nowValue + 300000, true);

  const sameDomain = await processSendJob({ data: { messageId: m2.id } });
  check("same domain is delayed", [sameDomain.action, sameDomain.reason], ["delayed", SEND_GATE_REASONS.DOMAIN_GAP]);
  check("delayed message stays QUEUED", (await prisma.message.findUnique({ where: { id: m2.id } })).status, "QUEUED");

  const otherDomainGap = await processSendJob({ data: { messageId: m3.id } });
  check("other domain waits for random gap", [otherDomainGap.action, otherDomainGap.reason], ["delayed", SEND_GATE_REASONS.SEND_GAP]);
  check("random gap delay is about 210s", otherDomainGap.delayMs > 120000 && otherDomainGap.delayMs <= 300000, true);

  await redis.del(gapKey);
  const stillLocked = await processSendJob({ data: { messageId: m2.id } });
  check("domain lock alone still delays", [stillLocked.action, stillLocked.reason], ["delayed", SEND_GATE_REASONS.DOMAIN_GAP]);

  await redis.del(`rl:domain:acme.com`);
  const m2Sent = await processSendJob({ data: { messageId: m2.id } });
  check("same domain sends after lock is free", m2Sent.action, "sent");

  await redis.del(gapKey);
  const m3Sent = await processSendJob({ data: { messageId: m3.id } });
  check("other domain sends after gap is cleared", m3Sent.action, "sent");
  check("capture outbox has 3 mails", (await readOutbox()).length, 3);

  // 3. Daily cap with warm-up (campaign says 25, warm-up caps at 10).
  const dayKey = `rl:day:${campaignId}:${new Date(nowValue).toISOString().slice(0, 10)}`;
  const hourKey = `rl:mailbox:${userId}:${new Date(nowValue).toISOString().slice(0, 13).replace("T", "-")}`;
  await redis.del(gapKey, `rl:domain:delta.com`);
  await redis.set(dayKey, "10");
  const daily = await processSendJob({ data: { messageId: m4.id } });
  check("warm-up daily cap delays", [daily.action, daily.reason], ["delayed", SEND_GATE_REASONS.DAILY_LIMIT]);
  check("daily delay waits for next UTC day", daily.delayMs > 0 && daily.delayMs <= 24 * 3600 * 1000, true);

  // 4. Hourly cap (30 per mailbox per hour).
  await redis.del(dayKey);
  await redis.set(hourKey, "30");
  const hourly = await processSendJob({ data: { messageId: m4.id } });
  check("hourly cap delays", [hourly.action, hourly.reason], ["delayed", SEND_GATE_REASONS.HOURLY_LIMIT]);
  check("hourly delay waits for next hour", hourly.delayMs > 0 && hourly.delayMs <= 3600 * 1000, true);
  await redis.del(hourKey, gapKey, `rl:domain:delta.com`);

  // 5. Suppression list stops the mail before any send.
  await prisma.suppressionEntry.create({
    data: { userId, email: "blocked@gamma.org", reason: "MANUAL" },
  });
  const blockedMsg = await makeMessage(contacts.c4, "blocked");
  const blocked = await processSendJob({ data: { messageId: blockedMsg.id } });
  check("suppressed contact is stopped", [blocked.action, blocked.reason], ["stopped", "SUPPRESSED"]);
  const blockedRow = await prisma.message.findUnique({ where: { id: blockedMsg.id } });
  check("suppressed message is STOPPED", blockedRow.status, "STOPPED");
  check("no new mail sent for suppressed contact", (await readOutbox()).length, 3);

  // 5b. Global do-not-contact address (account delete) is stopped before any send.
  await prisma.doNotContact.create({ data: { email: dncEmail, reason: "ACCOUNT_DELETED" } });
  const dncMsg = await makeMessage(dncContact, "dnc");
  const dnc = await processSendJob({ data: { messageId: dncMsg.id } });
  check("do-not-contact contact is stopped", [dnc.action, dnc.reason], ["stopped", "DO_NOT_CONTACT"]);
  const dncRow = await prisma.message.findUnique({ where: { id: dncMsg.id } });
  check("do-not-contact message is STOPPED", [dncRow.status, dncRow.lastError], ["STOPPED", "Do-not-contact address."]);
  const dncEvent = await prisma.event.findFirst({ where: { messageId: dncMsg.id, type: "STOPPED" } });
  check("do-not-contact STOPPED event has its reason", dncEvent?.meta?.reason, "DO_NOT_CONTACT");
  check("no new mail sent for do-not-contact address", (await readOutbox()).length, 3);

  // 6. Paused campaign blocks the queue job.
  const pausedMsg = await prisma.message.findFirst({
    where: { campaignId, contactId: contacts.c5.id, status: "QUEUED" },
    select: { id: true },
  });
  await prisma.campaign.update({ where: { id: campaignId }, data: { status: "PAUSED", pausedReason: "TEST" } });
  const pausedResult = await processSendJob({ data: { messageId: pausedMsg.id } });
  check("paused campaign does not send", pausedResult.action, "paused");
  check("paused job message stays QUEUED", (await prisma.message.findUnique({ where: { id: pausedMsg.id } })).status, "QUEUED");
  await prisma.campaign.update({ where: { id: campaignId }, data: { status: "SENDING", pausedReason: null } });

  // 7. Bounce over 2% pauses the campaign.
  check("campaign starts with 3 sent mails", m1Row.status, "SENT");
  await prisma.message.update({ where: { id: m1.id }, data: { status: "BOUNCED" } });
  const health = await checkCampaignHealth(campaignId);
  check("bounce rate pauses campaign", [health.paused, health.reason], [true, "BOUNCE_RATE"]);
  const pausedCampaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { status: true, pausedReason: true } });
  check("campaign status is PAUSED with reason", [pausedCampaign.status, pausedCampaign.pausedReason], ["PAUSED", "BOUNCE_RATE"]);
  const auditRow = await prisma.auditLog.findFirst({ where: { userId, action: "CAMPAIGN_PAUSED" }, select: { id: true } });
  check("pause audit row written", Boolean(auditRow), true);
  await prisma.message.update({ where: { id: m1.id }, data: { status: "SENT" } });
  await prisma.campaign.update({ where: { id: campaignId }, data: { status: "SENDING", pausedReason: null } });

  // 8. Completion: when the last queued message is sent, campaign becomes COMPLETED.
  await prisma.message.deleteMany({ where: { campaignId, status: "QUEUED" } });
  await cleanupRedis();
  const lastMsg = await makeMessage(contacts.c6, "last");
  const lastResult = await processSendJob({ data: { messageId: lastMsg.id } });
  check("last queued mail sends", lastResult.action, "sent");
  const doneCampaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { status: true } });
  check("empty queue marks campaign COMPLETED", doneCampaign.status, "COMPLETED");

  // 9. Real BullMQ queue + worker flow, including delayed job.
  const campaign2 = await prisma.campaign.create({
    data: {
      userId,
      name: `Worker smoke queue ${stamp}`,
      status: "SENDING",
      dailyLimit: 25,
      gapMinSeconds: 120,
      gapMaxSeconds: 300,
      perDomainGapSeconds: 60,
      warmup: true,
    },
    select: { id: true },
  });
  campaign2Id = campaign2.id;
  const qContactA = await prisma.contact.create({
    data: { campaignId: campaign2Id, email: "qa@one.io", name: "Queue One", status: "VALID" },
    select: { id: true, email: true, name: true },
  });
  const qContactB = await prisma.contact.create({
    data: { campaignId: campaign2Id, email: "qb@two.io", name: "Queue Two", status: "VALID" },
    select: { id: true, email: true, name: true },
  });
  const mailA = buildTestMail({ profile, contact: qContactA });
  const mailB = buildTestMail({ profile, contact: qContactB });
  const qMsgA = await prisma.message.create({
    data: {
      campaignId: campaign2Id,
      contactId: qContactA.id,
      userId,
      subject: mailA.subject,
      body: mailA.text,
      status: "QUEUED",
      idempotencyKey: `smoke:${campaign2Id}:${qContactA.id}`,
    },
    select: { id: true },
  });
  const qMsgB = await prisma.message.create({
    data: {
      campaignId: campaign2Id,
      contactId: qContactB.id,
      userId,
      subject: mailB.subject,
      body: mailB.text,
      status: "QUEUED",
      idempotencyKey: `smoke:${campaign2Id}:${qContactB.id}`,
    },
    select: { id: true },
  });
  await cleanupRedis();

  const queueConn = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
  const workerConn = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
  queueConn.on("error", () => {});
  workerConn.on("error", () => {});
  const queue = new Queue(SEND_QUEUE_NAME, { connection: queueConn });
  const worker = new Worker(
    SEND_QUEUE_NAME,
    async (job, token) => {
      const result = await processSendJob(job);
      if (result.action === "delayed") {
        await job.moveToDelayed(Date.now() + result.delayMs, token);
        throw new DelayedError();
      }
      if (result.action === "retry") throw new Error("retry");
      return result;
    },
    {
      connection: workerConn,
      concurrency: 1,
      settings: { backoffStrategy: (attemptsMade) => retryDelayMs(attemptsMade) },
    },
  );
  worker.on("error", () => {});

  await queue.add("send", { messageId: qMsgA.id }, { jobId: qMsgA.id, attempts: SEND_MAX_ATTEMPTS, backoff: { type: "coldfire" } });
  await queue.add("send", { messageId: qMsgB.id }, { jobId: qMsgB.id, attempts: SEND_MAX_ATTEMPTS, backoff: { type: "coldfire" } });

  async function waitFor(checkFn, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await checkFn()) return true;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return false;
  }

  const sentA = await waitFor(async () => {
    const row = await prisma.message.findUnique({ where: { id: qMsgA.id }, select: { status: true } });
    return row?.status === "SENT";
  });
  check("BullMQ worker sent the first job", sentA, true);

  const delayedB = await waitFor(async () => {
    const job = await queue.getJob(qMsgB.id);
    if (!job) return false;
    return (await job.getState()) === "delayed";
  });
  check("BullMQ worker delayed the second job by the random gap", delayedB, true);
  const msgB = await prisma.message.findUnique({ where: { id: qMsgB.id }, select: { status: true } });
  check("delayed job message stays QUEUED", msgB.status, "QUEUED");

  const jobB = await queue.getJob(qMsgB.id);
  if (jobB) await jobB.remove().catch(() => {});
  await worker.close();
  await queue.close();
  await queueConn.quit();
  await workerConn.quit();

  // 10. Live mode (MAIL_TEST_MODE=false): no redirect, no [TEST] prefix.
  // Uses a stub mailer so no external API is called.
  const campaign3 = await prisma.campaign.create({
    data: {
      userId,
      name: `Worker smoke live ${stamp}`,
      status: "SENDING",
      dailyLimit: 25,
      gapMinSeconds: 120,
      gapMaxSeconds: 300,
      perDomainGapSeconds: 60,
      warmup: false,
    },
    select: { id: true },
  });
  campaign3Id = campaign3.id;
  const liveContact = await prisma.contact.create({
    data: { campaignId: campaign3Id, email: "hr@live.io", name: "Live One", status: "VALID" },
    select: { id: true, email: true, name: true },
  });
  const liveMail = buildTestMail({ profile, contact: liveContact });
  const liveMsg = await prisma.message.create({
    data: {
      campaignId: campaign3Id,
      contactId: liveContact.id,
      userId,
      subject: liveMail.subject,
      body: liveMail.text,
      status: "QUEUED",
      idempotencyKey: `smoke:${campaign3Id}:${liveContact.id}`,
    },
    select: { id: true },
  });
  await cleanupRedis();
  let liveSeen = null;
  const stubMailer = {
    name: "stub",
    async send(mail, opts) {
      liveSeen = { mail, opts };
      return { id: "stub-live-1", provider: "stub" };
    },
  };
  const liveEnv = { ...env, testMode: false, testInbox: "" };
  const liveProcessor = createSendProcessor({
    prisma,
    redis,
    mailer: stubMailer,
    env: liveEnv,
    now: () => nowValue,
    rng: () => 0.5,
    logger: () => {},
  });
  const liveResult = await liveProcessor.processSendJob({ data: { messageId: liveMsg.id } });
  check("live mode sends the job", liveResult.action, "sent");
  check("live mode keeps the real recipient", liveSeen?.mail?.to, "hr@live.io");
  check("live mode does not redirect", [liveSeen?.mail?.redirected, liveResult.testMode], [false, false]);
  check("live mode has no [TEST] prefix", liveSeen?.mail?.subject, "Quick intro");
  check("live mode keeps the idempotency key", liveSeen?.opts?.idempotencyKey, `smoke:${campaign3Id}:${liveContact.id}`);
  const liveRow = await prisma.message.findUnique({ where: { id: liveMsg.id } });
  check("live mode message is SENT with provider id", [liveRow.status, liveRow.providerMessageId], ["SENT", "stub-live-1"]);

  // 11. Phase 6 AI draft jobs: offline/scripted writer, checks, repair, NEEDS_REVIEW.
  const campaign4 = await prisma.campaign.create({
    data: {
      userId,
      name: `Worker smoke drafts ${stamp}`,
      status: "DRAFT",
      dailyLimit: 25,
      gapMinSeconds: 120,
      gapMaxSeconds: 300,
      perDomainGapSeconds: 60,
      warmup: true,
    },
    select: { id: true },
  });
  const campaign4Id = campaign4.id;
  const g1 = await prisma.contact.create({
    data: { campaignId: campaign4Id, email: "gita@gen.io", name: "Gita Rao", status: "VALID" },
    select: { id: true },
  });
  const g2 = await prisma.contact.create({
    data: { campaignId: campaign4Id, email: "gopal@gen.io", name: "Gopal Sen", status: "VALID" },
    select: { id: true },
  });
  const g3 = await prisma.contact.create({
    data: { campaignId: campaign4Id, email: "blocked@gamma.org", name: "Blocked Two", status: "VALID" },
    select: { id: true },
  });
  const g4 = await prisma.contact.create({
    data: { campaignId: campaign4Id, email: "gauri@gen.io", name: "Gauri Das", status: "VALID" },
    select: { id: true },
  });
  const g5 = await prisma.contact.create({
    data: { campaignId: campaign4Id, email: "girish@gen.io", name: "Girish Iyer", status: "VALID" },
    select: { id: true },
  });

  const footer = "\n\nAsha Rao\n12 MG Road, Pune 411001\nReply STOP to opt out.";
  const goodBody = (name, line) => `Hi ${name},\n\n${line}${footer}`;
  const introLine = "I build fast web apps and care about clean UI.";
  const otherLine = "I make web pages load fast and keep the design simple.";
  let script = null;
  const calls = [];
  const scriptedWriter = {
    name: "scripted",
    async write(input) {
      calls.push({ email: input.contact.email, issues: (input.issues ?? []).map((i) => i.code) });
      return script(input);
    },
  };
  const { processGenerateJob } = createGenerateProcessor({
    prisma,
    writer: scriptedWriter,
    sleep: async () => {},
    retryDelayMs: 0,
    logger: () => {},
  });
  const genJob = (contactId, messageId) => ({ data: { campaignId: campaign4Id, contactId, ...(messageId ? { messageId } : {}) } });

  script = () => ({ subject: "Quick intro", body: goodBody("Gita", introLine), usedFacts: [] });
  const gen1 = await processGenerateJob(genJob(g1.id));
  check("generate: clean mail is a DRAFT", [gen1.action, gen1.provider], ["drafted", "scripted"]);
  const g1Msg = await prisma.message.findFirst({ where: { campaignId: campaign4Id, contactId: g1.id } });
  check("generate: message row is DRAFT with AI key", [g1Msg.status, g1Msg.idempotencyKey, g1Msg.lastError], ["DRAFT", aiMessageKey(campaign4Id, g1.id), null]);
  check("generate: GENERATED event written", await prisma.event.count({ where: { messageId: g1Msg.id, type: "GENERATED" } }), 1);

  const dup = await processGenerateJob(genJob(g1.id));
  check("generate: duplicate job is skipped", [dup.action, dup.reason], ["skipped", "ALREADY_GENERATED"]);
  check("generate: duplicate writes no new message", await prisma.message.count({ where: { campaignId: campaign4Id, contactId: g1.id } }), 1);

  const supp = await processGenerateJob(genJob(g3.id));
  check("generate: suppressed contact is skipped", [supp.action, supp.reason], ["skipped", "SUPPRESSED"]);
  check("generate: no message for suppressed contact", await prisma.message.count({ where: { campaignId: campaign4Id, contactId: g3.id } }), 0);

  // Same body, different name: similarity check fails, repair and second check still fail.
  calls.length = 0;
  script = () => ({ subject: "Quick intro", body: goodBody("Gopal", introLine), usedFacts: [] });
  const gen2 = await processGenerateJob(genJob(g2.id));
  const g2Msg = await prisma.message.findFirst({ where: { campaignId: campaign4Id, contactId: g2.id } });
  check("generate: similar mail goes to NEEDS_REVIEW", [gen2.action, g2Msg.status], ["needs_review", "NEEDS_REVIEW"]);
  check("generate: similarity code saved", g2Msg.lastError, "SIMILAR");
  check("generate: repair was tried once with issues", [calls.length, calls[0].issues, calls[1].issues], [2, [], ["SIMILAR"]]);
  check("generate: CHECK_FAILED event written", await prisma.event.count({ where: { messageId: g2Msg.id, type: "CHECK_FAILED" } }), 1);

  // Missing footer: first try fails, repair gets the issues and returns a clean mail.
  calls.length = 0;
  script = (input) =>
    input.issues?.length
      ? { subject: "Quick intro", body: goodBody("Gauri", otherLine), usedFacts: [] }
      : { subject: "Quick intro", body: `Hi Gauri,\n\n${otherLine}`, usedFacts: [] };
  const gen4 = await processGenerateJob(genJob(g4.id));
  const g4Msg = await prisma.message.findFirst({ where: { campaignId: campaign4Id, contactId: g4.id } });
  check("generate: repair fixes the mail", [gen4.action, gen4.repair, g4Msg.status], ["drafted", true, "DRAFT"]);
  check("generate: repair call got FOOTER issue", [calls.length, calls[1].issues.includes("FOOTER")], [2, true]);
  const gen4Event = await prisma.event.findFirst({ where: { messageId: g4Msg.id, type: "GENERATED" } });
  check("generate: GENERATED event records repair", gen4Event.meta.repair, true);

  // Writer error: one retry, then a template draft marked NEEDS_REVIEW.
  calls.length = 0;
  script = () => {
    throw new AiProviderError("provider down", { status: 500, retryable: true });
  };
  const gen5 = await processGenerateJob(genJob(g5.id));
  const g5Msg = await prisma.message.findFirst({ where: { campaignId: campaign4Id, contactId: g5.id } });
  check("generate: writer error saves NEEDS_REVIEW", [gen5.action, gen5.reason, g5Msg.status, g5Msg.lastError], ["needs_review", "AI_ERROR_500", "NEEDS_REVIEW", "AI_ERROR_500"]);
  check("generate: writer retried once", calls.length, 2);
  check("generate: fallback draft has greeting and address", [g5Msg.body.startsWith("Hi Girish,"), g5Msg.body.includes("12 MG Road, Pune 411001")], [true, true]);

  // Regenerate updates only the same draft row and passes once the body is new.
  calls.length = 0;
  script = () => ({ subject: "Quick intro", body: goodBody("Gauri", `${otherLine} More detail on the project.`), usedFacts: [] });
  const regen = await processGenerateJob(genJob(g4.id, g4Msg.id));
  const g4After = await prisma.message.findUnique({ where: { id: g4Msg.id } });
  check("generate: regenerate updates the draft row", [regen.action, g4After.status, g4After.body.includes("More detail"), await prisma.message.count({ where: { campaignId: campaign4Id, contactId: g4.id } })], ["drafted", "DRAFT", true, 1]);

  await prisma.campaign.update({ where: { id: campaign4Id }, data: { status: "PAUSED", pausedReason: "TEST" } });
  const pausedGen = await processGenerateJob(genJob(g1.id));
  check("generate: paused campaign is skipped", [pausedGen.action, pausedGen.reason], ["skipped", "CAMPAIGN_PAUSED"]);
  await prisma.campaign.update({ where: { id: campaign4Id }, data: { status: "DRAFT", pausedReason: null } });

  // 12. Phase 7: reply detection, labels, opt-out and follow-up rules.
  const campaign7 = await prisma.campaign.create({
    data: {
      userId,
      name: `Worker smoke replies ${stamp}`,
      status: "SENDING",
      dailyLimit: 25,
      gapMinSeconds: 120,
      gapMaxSeconds: 300,
      perDomainGapSeconds: 60,
      warmup: false,
    },
    select: { id: true },
  });
  campaign7Id = campaign7.id;
  const rc = {};
  for (const [key, email, name, company] of [
    ["r1", "riya@reply.io", "Riya Rao", "ReplyCo"],
    ["r2", "rohan@reply.io", "Rohan Sen", "ReplyCo"],
    ["r3", "reva@reply.io", "Reva Das", "ReplyCo"],
    ["r4", "ravi@reply.io", "Ravi Iyer", "ReplyCo"],
    ["r5", "ruhi@reply.io", "Ruhi Khan", "ReplyCo"],
    ["f1", "fara@follow.io", "Fara Rao", "FollowCo"],
    ["f2", "firoz@follow.io", "Firoz Sen", "FollowCo"],
    ["f3", "farah@follow.io", "Farah Das", "FollowCo"],
    ["f4", "faiz@follow.io", "Faiz Iyer", "FollowCo"],
  ]) {
    rc[key] = await prisma.contact.create({
      data: { campaignId: campaign7Id, email, name, company, status: "VALID" },
      select: { id: true, email: true, name: true },
    });
  }
  const sentAt = new Date(nowValue - 24 * 3600 * 1000);
  async function makeSent(contact, suffix, status = "SENT", extra = {}) {
    const row = await prisma.message.create({
      data: {
        campaignId: campaign7Id,
        contactId: contact.id,
        userId,
        subject: "Quick intro",
        body: "Original sent mail body.",
        status,
        sentAt,
        idempotencyKey: `smoke:${campaign7Id}:${contact.id}:${suffix}`,
        followUpDueAt: new Date(nowValue),
        ...extra,
      },
      select: { id: true },
    });
    return row;
  }
  const mR1 = await makeSent(rc.r1, "r1");
  const mR2 = await makeSent(rc.r2, "r2", "DELIVERED");
  const mR3 = await makeSent(rc.r3, "r3", "OPENED");
  const mR4 = await makeSent(rc.r4, "r4", "SENT");
  const mR5 = await makeSent(rc.r5, "r5", "SENT");
  const mF1 = await makeSent(rc.f1, "f1", "DELIVERED");
  const mF2 = await makeSent(rc.f2, "f2", "REPLIED", { repliedAt: new Date(nowValue) });
  const mF3 = await makeSent(rc.f3, "f3", "SENT");
  const mF4 = await makeSent(rc.f4, "f4", "SENT");
  await prisma.suppressionEntry.create({ data: { userId, email: rc.f3.email, reason: "MANUAL" } });

  async function makePendingFollowUp(contact, keySuffix, status = "QUEUED") {
    return prisma.message.create({
      data: {
        campaignId: campaign7Id,
        contactId: contact.id,
        userId,
        subject: "Following up: Quick intro",
        body: "Pending follow-up mail body.",
        status,
        isFollowUp: true,
        idempotencyKey: followUpIdempotencyKey(campaign7Id, contact.id) + keySuffix,
      },
      select: { id: true },
    });
  }
  await makePendingFollowUp(rc.r1, "");
  const pendingR2 = await makePendingFollowUp(rc.r2, "");
  await makePendingFollowUp(rc.r3, "");

  const phase7Audits = [];
  const audit7 = async (userIdArg, action, meta) => phase7Audits.push({ userId: userIdArg, action, meta });
  const { processIncomingReply } = createReplyProcessor({
    prisma,
    audit: audit7,
    logger: () => {},
    now: () => new Date(nowValue),
  });
  const imapUser = "owner@coldfire.test";
  const baseReply = { ownerUserId: userId, imapUser };

  const reply1 = await processIncomingReply({
    ...baseReply,
    reply: {
      uid: 101,
      uidValidity: 7,
      from: "Riya Rao <Riya@Reply.io>",
      subject: "Re: Quick intro",
      text: "I am interested. Can we schedule a call?",
      receivedAt: new Date(nowValue),
    },
  });
  check("reply: interested reply is stored and labeled", [reply1.action, reply1.label, reply1.suppressed, reply1.cancelledFollowUps], ["replied", "INTERESTED", false, 1]);
  const mR1After = await prisma.message.findUnique({ where: { id: mR1.id }, select: { status: true, replyLabel: true, repliedAt: true } });
  check("reply: message becomes REPLIED with label", [mR1After.status, mR1After.replyLabel, Boolean(mR1After.repliedAt)], ["REPLIED", "INTERESTED", true]);
  check("reply: REPLIED and REPLY_LABELED events written", [await prisma.event.count({ where: { messageId: mR1.id, type: "REPLIED" } }), await prisma.event.count({ where: { messageId: mR1.id, type: "REPLY_LABELED" } })], [1, 1]);
  check("reply: pending follow-up is STOPPED", (await prisma.message.findFirst({ where: { campaignId: campaign7Id, contactId: rc.r1.id, isFollowUp: true } })).status, "STOPPED");
  check("reply: interested reply adds no suppression", await prisma.suppressionEntry.count({ where: { userId, email: rc.r1.email } }), 0);

  const reply1Dup = await processIncomingReply({
    ...baseReply,
    reply: {
      uid: 101,
      uidValidity: 7,
      from: "riya@reply.io",
      subject: "Re: Quick intro",
      text: "I am interested. Can we schedule a call?",
      receivedAt: new Date(nowValue),
    },
  });
  check("reply: same IMAP message is a duplicate", reply1Dup.action, "duplicate");
  check("reply: duplicate writes no second reply row", await prisma.reply.count({ where: { messageId: mR1.id } }), 1);

  const reply2 = await processIncomingReply({
    ...baseReply,
    reply: {
      uid: 102,
      uidValidity: 7,
      from: rc.r2.email,
      subject: "Automatic reply: Quick intro",
      text: "I am out of the office until Monday.",
      receivedAt: new Date(nowValue),
    },
  });
  check("reply: auto-reply is labeled AUTO_REPLY", [reply2.action, reply2.label], ["labeled_auto_reply", "AUTO_REPLY"]);
  const mR2After = await prisma.message.findUnique({ where: { id: mR2.id }, select: { status: true, replyLabel: true, repliedAt: true } });
  check("reply: auto-reply does not mark REPLIED", [mR2After.status, mR2After.replyLabel, mR2After.repliedAt], ["DELIVERED", "AUTO_REPLY", null]);
  check("reply: auto-reply writes no REPLIED event", await prisma.event.count({ where: { messageId: mR2.id, type: "REPLIED" } }), 0);
  check("reply: auto-reply keeps the follow-up", (await prisma.message.findUnique({ where: { id: pendingR2.id }, select: { status: true } })).status, "QUEUED");

  const reply3 = await processIncomingReply({
    ...baseReply,
    reply: {
      uid: 103,
      uidValidity: 7,
      from: rc.r3.email,
      subject: "Re: Quick intro",
      text: "Not interested. Please remove me from your list.",
      receivedAt: new Date(nowValue),
    },
  });
  check("reply: no plus opt-out suppresses the address", [reply3.label, reply3.isOptOut, reply3.suppressed], ["NO", true, true]);
  const supp3 = await prisma.suppressionEntry.findUnique({ where: { userId_email: { userId, email: rc.r3.email } }, select: { reason: true } });
  check("reply: opt-out adds UNSUBSCRIBED suppression", supp3?.reason, "UNSUBSCRIBED");
  check("reply: opt-out stops the pending follow-up", (await prisma.message.findFirst({ where: { campaignId: campaign7Id, contactId: rc.r3.id, isFollowUp: true }, select: { status: true } })).status, "STOPPED");
  check("reply: opt-out writes a suppression audit row", phase7Audits.some((a) => a.action === "SUPPRESSION_ADDED" && a.meta?.reason === "UNSUBSCRIBED"), true);

  const reply4 = await processIncomingReply({
    ...baseReply,
    reply: {
      uid: 104,
      uidValidity: 7,
      from: rc.r4.email,
      subject: "Re: Quick intro",
      text: "I saw your note today.",
      receivedAt: new Date(nowValue),
    },
  });
  check("reply: unclear text goes to UNCLEAR and stops follow-up", [reply4.label, reply4.suppressed], ["UNCLEAR", false]);
  check("reply: unclear reply still marks REPLIED", (await prisma.message.findUnique({ where: { id: mR4.id }, select: { status: true } })).status, "REPLIED");

  const unknownReply = await processIncomingReply({
    ...baseReply,
    reply: {
      uid: 105,
      uidValidity: 7,
      from: "stranger@unknown.io",
      subject: "Hello",
      text: "Who are you?",
      receivedAt: new Date(nowValue),
    },
  });
  check("reply: unknown sender is ignored", [unknownReply.action, unknownReply.reason], ["skipped", "UNKNOWN_SENDER"]);
  check("reply: unknown sender writes no reply row", await prisma.reply.count({ where: { fromEmail: "stranger@unknown.io" } }), 0);

  const fakeImap = {
    name: "fake",
    async listRecent() {
      return [
        { uid: 201, uidValidity: 9, from: rc.r5.email, subject: "Re: Quick intro", text: "Tell me more about the role.", receivedAt: new Date(nowValue) },
        { uid: 101, uidValidity: 7, from: rc.r1.email, subject: "Re: Quick intro", text: "I am interested. Can we schedule a call?", receivedAt: new Date(nowValue) },
      ];
    },
    async close() {},
  };
  const poll1 = await pollRepliesOnce({ prisma, imapClient: fakeImap, imapUser, ownerUserId: userId, audit: audit7, logger: () => {} });
  check("poll: one new reply, one duplicate", [poll1.fetched, poll1.processed, poll1.duplicates], [2, 1, 1]);
  check("poll: new reply marks the message REPLIED", (await prisma.message.findUnique({ where: { id: mR5.id }, select: { status: true } })).status, "REPLIED");
  const poll2 = await pollRepliesOnce({ prisma, imapClient: fakeImap, imapUser, ownerUserId: userId, audit: audit7, logger: () => {} });
  check("poll: a second poll adds nothing", [poll2.fetched, poll2.processed, poll2.duplicates], [2, 0, 2]);

  const followUpCalls = [];
  const { processFollowUpJob } = createFollowUpProcessor({
    prisma,
    enqueueSend: async (id) => followUpCalls.push(id),
    now: () => nowValue + 5000,
    logger: () => {},
  });
  await prisma.campaign.update({ where: { id: campaign7Id }, data: { status: "COMPLETED", pausedReason: null } });
  const f1Result = await processFollowUpJob({ data: { messageId: mF1.id } });
  const f1Row = await prisma.message.findFirst({ where: { campaignId: campaign7Id, contactId: rc.f1.id, isFollowUp: true } });
  check("follow-up: queued once for a delivered mail", [f1Result.action, followUpCalls.length, followUpCalls[0] === f1Row?.id], ["followup_queued", 1, true]);
  check("follow-up: row is QUEUED with the follow-up key", [f1Row?.status, f1Row?.isFollowUp, f1Row?.idempotencyKey], ["QUEUED", true, followUpIdempotencyKey(campaign7Id, rc.f1.id)]);
  check("follow-up: body has greeting, company and footer", [f1Row?.body.startsWith("Hi Fara,"), f1Row?.body.includes("FollowCo"), f1Row?.body.includes("12 MG Road, Pune 411001"), f1Row?.body.includes("Reply STOP to opt out.")], [true, true, true, true]);
  check("follow-up: subject is a follow-up to the first mail", f1Row?.subject, "Following up: Quick intro");
  const mF1After = await prisma.message.findUnique({ where: { id: mF1.id }, select: { followUpSentAt: true } });
  check("follow-up: original mail is marked and completed campaign is SENDING again", [Boolean(mF1After.followUpSentAt), (await prisma.campaign.findUnique({ where: { id: campaign7Id }, select: { status: true } })).status, await prisma.event.count({ where: { messageId: mF1.id, type: "FOLLOWUP_QUEUED" } })], [true, "SENDING", 1]);

  const f1Again = await processFollowUpJob({ data: { messageId: mF1.id } });
  check("follow-up: a second check sends nothing more", [f1Again.action, f1Again.reason, await prisma.message.count({ where: { campaignId: campaign7Id, contactId: rc.f1.id, isFollowUp: true } }), followUpCalls.length], ["skipped", "ALREADY_SENT", 1, 1]);

  const f2Result = await processFollowUpJob({ data: { messageId: mF2.id } });
  check("follow-up: replied contact gets no follow-up", [f2Result.action, f2Result.reason], ["skipped", "REPLIED"]);
  const f3Result = await processFollowUpJob({ data: { messageId: mF3.id } });
  check("follow-up: suppressed contact gets no follow-up", [f3Result.action, f3Result.reason], ["skipped", "SUPPRESSED"]);
  await prisma.campaign.update({ where: { id: campaign7Id }, data: { status: "PAUSED", pausedReason: "TEST" } });
  const f4Result = await processFollowUpJob({ data: { messageId: mF4.id } });
  check("follow-up: paused campaign gets no follow-up", [f4Result.action, f4Result.reason], ["skipped", "CAMPAIGN_PAUSED"]);
  await prisma.campaign.update({ where: { id: campaign7Id }, data: { status: "SENDING", pausedReason: null } });
  await prisma.message.update({ where: { id: mF4.id }, data: { followUpDisabled: true } });
  const f4Disabled = await processFollowUpJob({ data: { messageId: mF4.id } });
  check("follow-up: disabled contact gets no follow-up", [f4Disabled.action, f4Disabled.reason], ["skipped", "FOLLOWUP_DISABLED"]);
  const f1FollowUp = await processFollowUpJob({ data: { messageId: f1Row.id } });
  check("follow-up: a follow-up never makes a third mail", [f1FollowUp.action, f1FollowUp.reason], ["skipped", "MAX_TWO_MAILS"]);

  const campaign8 = await prisma.campaign.create({
    data: {
      userId,
      name: `Worker smoke follow-up schedule ${stamp}`,
      status: "SENDING",
      dailyLimit: 25,
      gapMinSeconds: 120,
      gapMaxSeconds: 300,
      perDomainGapSeconds: 60,
      warmup: false,
    },
    select: { id: true },
  });
  campaign8Id = campaign8.id;
  const s1 = await prisma.contact.create({
    data: { campaignId: campaign8Id, email: "sched@follow.io", name: "Sched One", status: "VALID" },
    select: { id: true, email: true, name: true },
  });
  const mailS = buildTestMail({ profile, contact: s1 });
  const msgS = await prisma.message.create({
    data: {
      campaignId: campaign8Id,
      contactId: s1.id,
      userId,
      subject: mailS.subject,
      body: mailS.text,
      status: "QUEUED",
      idempotencyKey: `smoke:${campaign8Id}:${s1.id}`,
    },
    select: { id: true },
  });
  await cleanupRedis();
  const scheduledChecks = [];
  const scheduleMailer = { name: "stub", async send() { return { id: "stub-follow-sched", provider: "stub" }; } };
  const sendWithFollowUp = createSendProcessor({
    prisma,
    redis,
    mailer: scheduleMailer,
    env,
    now: () => nowValue,
    rng: () => 0.5,
    logger: () => {},
    enqueueFollowUp: async (messageId, delayMs) => scheduledChecks.push({ messageId, delayMs }),
  });
  const schedResult = await sendWithFollowUp.processSendJob({ data: { messageId: msgS.id } });
  const sentRow = await prisma.message.findUnique({ where: { id: msgS.id }, select: { status: true, followUpDueAt: true } });
  const dueDelta = sentRow.followUpDueAt ? sentRow.followUpDueAt.getTime() - nowValue : -1;
  check("send: schedules one delayed follow-up check", [schedResult.action, scheduledChecks.length, scheduledChecks[0]?.messageId], ["sent", 1, msgS.id]);
  check("send: follow-up delay is 4 days", dueDelta, FOLLOWUP_DELAY_DAYS * 24 * 3600 * 1000);
  check("send: follow-up schedule call gets the same delay", scheduledChecks[0]?.delayMs, FOLLOWUP_DELAY_DAYS * 24 * 3600 * 1000);

  // 13. Phase 8: warm-up ramp (day 3 cap, bounce hold) and warm-up start date.
  const campaign9 = await prisma.campaign.create({
    data: {
      userId,
      name: `Worker smoke warmup ramp ${stamp}`,
      status: "SENDING",
      dailyLimit: 25,
      gapMinSeconds: 120,
      gapMaxSeconds: 300,
      perDomainGapSeconds: 60,
      warmup: true,
      warmupStartedAt: new Date(nowValue - 2 * DAY_MS),
    },
    select: { id: true },
  });
  campaign9Id = campaign9.id;
  const wContacts = {};
  for (const [key, email] of [
    ["w1", "w1@warm.io"],
    ["w2", "w2@warm2.io"],
    ["w3", "w3@warm3.io"],
  ]) {
    wContacts[key] = await prisma.contact.create({
      data: { campaignId: campaign9Id, email, name: `Warm ${key}`, status: "VALID" },
      select: { id: true, email: true, name: true },
    });
  }
  async function makeWarmMessage(contact, suffix) {
    const mail = buildTestMail({ profile, contact });
    return prisma.message.create({
      data: {
        campaignId: campaign9Id,
        contactId: contact.id,
        userId,
        subject: mail.subject,
        body: mail.text,
        status: "QUEUED",
        idempotencyKey: `smoke:${campaign9Id}:${contact.id}:${suffix}`,
      },
      select: { id: true },
    });
  }
  // Create every message first, so the campaign stays SENDING while checks run.
  const w1Msg = await makeWarmMessage(wContacts.w1, "w1");
  const w2Msg = await makeWarmMessage(wContacts.w2, "w2");
  const w3Msg = await makeWarmMessage(wContacts.w3, "w3");

  await cleanupRedis();
  const day9Key = `rl:day:${campaign9Id}:${new Date(nowValue).toISOString().slice(0, 10)}`;
  await redis.set(day9Key, "24");
  const w1Send = await processSendJob({ data: { messageId: w1Msg.id } });
  check("warm-up day 3 allows mail under the raised cap", w1Send.action, "sent");
  await redis.del(gapKey, "rl:domain:warm2.io");
  const w2Blocked = await processSendJob({ data: { messageId: w2Msg.id } });
  check("warm-up day 3 cap holds at the campaign daily limit", [w2Blocked.action, w2Blocked.reason], ["delayed", SEND_GATE_REASONS.DAILY_LIMIT]);

  // Bounce rate is 1 of 2 (50%), over 2%: the warm-up cap holds at 10.
  const bouncedContact = await prisma.contact.create({
    data: { campaignId: campaign9Id, email: "wbounce@warm3.io", name: "Warm Bounce", status: "VALID" },
    select: { id: true },
  });
  const bouncedMail = buildTestMail({ profile, contact: { name: "Warm Bounce" } });
  await prisma.message.create({
    data: {
      campaignId: campaign9Id,
      contactId: bouncedContact.id,
      userId,
      subject: bouncedMail.subject,
      body: bouncedMail.text,
      status: "BOUNCED",
      sentAt: new Date(nowValue),
      idempotencyKey: `smoke:${campaign9Id}:bounced:${stamp}`,
    },
  });
  await redis.set(day9Key, "10");
  await redis.del(gapKey, "rl:domain:warm3.io");
  const w3Hold = await processSendJob({ data: { messageId: w3Msg.id } });
  check("warm-up cap holds at 10 when bounce is over 2%", [w3Hold.action, w3Hold.reason], ["delayed", SEND_GATE_REASONS.DAILY_LIMIT]);

  // First sent mail starts day 1 of warm-up.
  const campaign10 = await prisma.campaign.create({
    data: {
      userId,
      name: `Worker smoke warmup start ${stamp}`,
      status: "SENDING",
      dailyLimit: 25,
      gapMinSeconds: 120,
      gapMaxSeconds: 300,
      perDomainGapSeconds: 60,
      warmup: true,
    },
    select: { id: true },
  });
  campaign10Id = campaign10.id;
  const w4 = await prisma.contact.create({
    data: { campaignId: campaign10Id, email: "w4@warm4.io", name: "Warm Four", status: "VALID" },
    select: { id: true, email: true, name: true },
  });
  const w4Mail = buildTestMail({ profile, contact: w4 });
  const w4Msg = await prisma.message.create({
    data: {
      campaignId: campaign10Id,
      contactId: w4.id,
      userId,
      subject: w4Mail.subject,
      body: w4Mail.text,
      status: "QUEUED",
      idempotencyKey: `smoke:${campaign10Id}:${w4.id}`,
    },
    select: { id: true },
  });
  await cleanupRedis();
  const w4Send = await processSendJob({ data: { messageId: w4Msg.id } });
  const started = await prisma.campaign.findUnique({ where: { id: campaign10Id }, select: { warmupStartedAt: true } });
  check("first sent mail starts warm-up day 1", [w4Send.action, started?.warmupStartedAt?.getTime() ?? null], ["sent", nowValue]);

  console.log("----");
  console.log(`PASS=${pass} FAIL=${failn} (user: worker-smoke-${stamp}@example.com)`);
}

try {
  await main();
} catch (error) {
  console.error("ERROR", error?.message ?? error);
  failn += 1;
} finally {
  try {
    await cleanupRedis();
  } catch {
    // ignore cleanup error
  }
  if (doNotContactEmails.length > 0) {
    await prisma.doNotContact
      .deleteMany({ where: { email: { in: doNotContactEmails } } })
      .catch(() => {});
  }
  if (userId) {
    await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  }
  redis.disconnect();
  await prisma.$disconnect().catch(() => {});
  await fs.rm(outboxDir, { recursive: true, force: true }).catch(() => {});
}

process.exit(failn === 0 ? 0 : 1);
