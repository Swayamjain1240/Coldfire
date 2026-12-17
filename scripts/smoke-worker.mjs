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
  SEND_GATE_REASONS,
  SEND_MAX_ATTEMPTS,
  SEND_QUEUE_NAME,
  buildTestMail,
  retryDelayMs,
} from "@coldfire/core";
import { createCaptureMailer } from "@coldfire/mailer";
import { AiProviderError } from "@coldfire/ai";
import { getWorkerEnv } from "../apps/worker/src/env.js";
import { createGenerateProcessor, aiMessageKey } from "../apps/worker/src/generate-processor.js";
import { createSendProcessor, redisKeys } from "../apps/worker/src/processor.js";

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
const domains = ["acme.com", "beta.io", "gamma.org", "delta.com", "zeta.io", "one.io", "two.io", "live.io"];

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
  if (userId) {
    await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  }
  redis.disconnect();
  await prisma.$disconnect().catch(() => {});
  await fs.rm(outboxDir, { recursive: true, force: true }).catch(() => {});
}

process.exit(failn === 0 ? 0 : 1);
