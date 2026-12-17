import test from "node:test";
import assert from "node:assert/strict";
import { createMailEventHandler } from "./mail-events.js";

function makePrisma({ message = null, seen = false, campaignStatus = "SENDING" } = {}) {
  const calls = [];
  const prisma = {
    calls,
    message: {
      async findFirst() {
        return message;
      },
      async updateMany(args) {
        calls.push(["message.updateMany", args]);
        return { count: 1 };
      },
      async count(args) {
        calls.push(["message.count", args]);
        if (args.where?.status === "BOUNCED") return 1;
        if (args.where?.status?.in) return 10;
        return 0;
      },
    },
    event: {
      async findFirst() {
        return seen ? { id: "evt_seen" } : null;
      },
      async create(args) {
        calls.push(["event.create", args]);
        return { id: "evt_1" };
      },
      async count() {
        return 0;
      },
    },
    suppressionEntry: {
      async upsert(args) {
        calls.push(["suppression.upsert", args]);
        return { id: "sup_1" };
      },
    },
    campaign: {
      async findUnique() {
        return { id: "camp_1", userId: "user_1", status: campaignStatus };
      },
      async updateMany(args) {
        calls.push(["campaign.updateMany", args]);
        return { count: 1 };
      },
    },
    auditLog: {
      async create(args) {
        calls.push(["auditLog.create", args]);
        return { id: "audit_1" };
      },
    },
  };
  return prisma;
}

const MESSAGE = {
  id: "msg_1",
  status: "SENT",
  userId: "user_1",
  campaignId: "camp_1",
  contact: { email: "hr@acme.com" },
};

test("delivered event moves SENT to DELIVERED and writes one event row", async () => {
  const prisma = makePrisma({ message: { ...MESSAGE } });
  const audits = [];
  const handler = createMailEventHandler({
    prisma,
    audit: async (...args) => audits.push(args),
  });
  const result = await handler(
    { type: "email.delivered", providerMessageId: "re_1", action: { type: "DELIVERED", status: "DELIVERED", from: ["SENT"] } },
    "evt_1",
  );
  assert.equal(result.handled, true);
  assert.equal(result.type, "DELIVERED");
  const update = prisma.calls.find((c) => c[0] === "message.updateMany");
  assert.deepEqual(update[1], { where: { id: "msg_1", status: "SENT" }, data: { status: "DELIVERED" } });
  const evt = prisma.calls.find((c) => c[0] === "event.create");
  assert.equal(evt[1].data.type, "DELIVERED");
  assert.equal(evt[1].data.meta.eventId, "evt_1");
  assert.equal(audits.length, 0);
});

test("opened event does not move a BOUNCED message back", async () => {
  const prisma = makePrisma({ message: { ...MESSAGE, status: "BOUNCED" } });
  const handler = createMailEventHandler({ prisma, audit: async () => {} });
  await handler(
    { type: "email.opened", providerMessageId: "re_1", action: { type: "OPENED", status: "OPENED", from: ["SENT", "DELIVERED"] } },
    "evt_2",
  );
  assert.equal(prisma.calls.some((c) => c[0] === "message.updateMany"), false);
  assert.equal(prisma.calls.some((c) => c[0] === "event.create"), true);
});

test("bounce event marks BOUNCED, suppresses the address and pauses a bad campaign", async () => {
  const prisma = makePrisma({ message: { ...MESSAGE } });
  const audits = [];
  const handler = createMailEventHandler({
    prisma,
    audit: async (...args) => audits.push(args),
    logger: () => {},
  });
  const result = await handler(
    { type: "email.bounced", providerMessageId: "re_1", action: { type: "BOUNCED", status: "BOUNCED", from: ["SENT", "DELIVERED", "OPENED"] } },
    "evt_3",
  );
  assert.equal(result.handled, true);
  assert.equal(result.suppressed, "BOUNCED");
  assert.equal(result.paused, true);
  const upsert = prisma.calls.find((c) => c[0] === "suppression.upsert");
  assert.equal(upsert[1].create.reason, "BOUNCED");
  assert.equal(upsert[1].where.userId_email.email, "hr@acme.com");
  assert.equal(audits[0][1], "SUPPRESSION_ADDED");
  assert.deepEqual(prisma.calls.find((c) => c[0] === "campaign.updateMany")[1].data, {
    status: "PAUSED",
    pausedReason: "BOUNCE_RATE",
  });
});

test("complaint event suppresses the address and writes a complaint event", async () => {
  const prisma = makePrisma({ message: { ...MESSAGE, status: "DELIVERED" } });
  const handler = createMailEventHandler({ prisma, audit: async () => {} });
  const result = await handler(
    { type: "email.complained", providerMessageId: "re_1", action: { type: "COMPLAINED", status: null, from: [] } },
    "evt_4",
  );
  assert.equal(result.suppressed, "COMPLAINED");
  const upsert = prisma.calls.find((c) => c[0] === "suppression.upsert");
  assert.equal(upsert[1].create.reason, "COMPLAINED");
  assert.equal(prisma.calls.some((c) => c[0] === "message.updateMany"), false);
});

test("a replayed provider event id is skipped", async () => {
  const prisma = makePrisma({ message: { ...MESSAGE }, seen: true });
  const handler = createMailEventHandler({ prisma, audit: async () => {} });
  const result = await handler(
    { type: "email.bounced", providerMessageId: "re_1", action: { type: "BOUNCED", status: "BOUNCED", from: ["SENT"] } },
    "evt_3",
  );
  assert.equal(result.duplicate, true);
  assert.equal(prisma.calls.length, 0);
});

test("unknown message and ignored events do not write", async () => {
  const prisma = makePrisma({ message: null });
  const handler = createMailEventHandler({ prisma, audit: async () => {} });
  const unknown = await handler(
    { type: "email.delivered", providerMessageId: "re_x", action: { type: "DELIVERED", status: "DELIVERED", from: ["SENT"] } },
    "evt_5",
  );
  assert.deepEqual(unknown, { handled: false, reason: "UNKNOWN_MESSAGE" });
  const ignored = await handler({ type: "email.sent", providerMessageId: "re_x", action: null }, "evt_6");
  assert.deepEqual(ignored, { handled: false, reason: "IGNORED_EVENT" });
  assert.equal(prisma.calls.length, 0);
});
