import test from "node:test";
import assert from "node:assert/strict";
import { computeSendStats, statusCountsFromGroups } from "../src/stats.js";
import { sendSchema } from "../src/validators.js";
import { buildIntroMail, buildTestMail } from "../src/templates.js";

test("computeSendStats folds statuses into funnel counts", () => {
  const stats = computeSendStats(
    {
      DRAFT: 2,
      QUEUED: 4,
      SENDING: 1,
      SENT: 5,
      DELIVERED: 3,
      OPENED: 2,
      REPLIED: 1,
      BOUNCED: 1,
      FAILED: 2,
      STOPPED: 1,
    },
    1,
  );
  assert.equal(stats.queued, 5);
  assert.equal(stats.sent, 12);
  assert.equal(stats.delivered, 6);
  assert.equal(stats.opened, 3);
  assert.equal(stats.replied, 1);
  assert.equal(stats.bounced, 1);
  assert.equal(stats.failed, 2);
  assert.equal(stats.complained, 1);
  assert.ok(Math.abs(stats.bounceRate - 1 / 12) < 1e-9);
  assert.ok(Math.abs(stats.complaintRate - 1 / 12) < 1e-9);
  assert.ok(Math.abs(stats.openRate - 3 / 12) < 1e-9);
});

test("computeSendStats is safe with no data", () => {
  const stats = computeSendStats({}, 0);
  assert.deepEqual(
    {
      queued: stats.queued,
      sent: stats.sent,
      delivered: stats.delivered,
      opened: stats.opened,
      bounced: stats.bounced,
      failed: stats.failed,
      complained: stats.complained,
      bounceRate: stats.bounceRate,
      complaintRate: stats.complaintRate,
    },
    {
      queued: 0,
      sent: 0,
      delivered: 0,
      opened: 0,
      bounced: 0,
      failed: 0,
      complained: 0,
      bounceRate: 0,
      complaintRate: 0,
    },
  );
});

test("statusCountsFromGroups reads Prisma groupBy rows", () => {
  const counts = statusCountsFromGroups([
    { status: "SENT", _count: { _all: 3 } },
    { status: "FAILED", _count: { _all: 1 } },
    {},
  ]);
  assert.deepEqual(counts, { SENT: 3, FAILED: 1 });
});

test("sendSchema defaults to 100 and rejects bad values and unknown fields", () => {
  assert.equal(sendSchema.parse({}).limit, 100);
  assert.equal(sendSchema.parse({ limit: 500 }).limit, 500);
  for (const bad of [{ limit: 0 }, { limit: 501 }, { limit: 1.5 }, { limit: "100" }, { limit: 10, to: "x" }]) {
    assert.equal(sendSchema.safeParse(bad).success, false);
  }
});

test("buildIntroMail is the shared plain template and buildTestMail stays an alias", () => {
  const input = {
    profile: {
      fullName: "Asha Rao",
      introText: "I build fast web apps.",
      postalAddress: "12 MG Road, Pune",
      optOutLine: "Reply STOP to opt out.",
    },
    contact: { name: "Priya Sharma", email: "priya@acme.com" },
  };
  assert.deepEqual(buildTestMail(input), buildIntroMail(input));
  assert.equal(buildIntroMail(input).subject, "Quick intro");
});
