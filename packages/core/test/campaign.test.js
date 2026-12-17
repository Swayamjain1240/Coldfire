import test from "node:test";
import assert from "node:assert/strict";
import { campaignSchema, importSchema, parseInput, profileSchema, testSendSchema } from "../src/validators.js";

test("profile schema fills defaults and trims text", () => {
  const result = profileSchema.safeParse({
    fullName: "  Asha Rao ",
    introText: "  I build web apps and like teams.  ",
    postalAddress: "12 MG Road, Pune",
  });
  assert.equal(result.success, true);
  assert.equal(result.data.fullName, "Asha Rao");
  assert.equal(result.data.roleTitle, "");
  assert.equal(result.data.optOutLine, "Reply STOP to opt out.");
});

test("profile schema rejects a short intro and unknown fields", () => {
  const short = parseInput(profileSchema, {
    fullName: "Asha",
    introText: "hi",
    postalAddress: "12 MG Road, Pune",
  });
  assert.ok(short.fields.introText);

  const extra = parseInput(profileSchema, {
    fullName: "Asha",
    introText: "A long enough intro text.",
    postalAddress: "12 MG Road, Pune",
    isAdmin: true,
  });
  assert.ok(extra.fields._);
});

test("campaign schema applies safe defaults and rejects bad limits", () => {
  const ok = campaignSchema.safeParse({ name: "Hiring" });
  assert.equal(ok.success, true);
  assert.equal(ok.data.dailyLimit, 25);
  assert.equal(ok.data.gapMinSeconds, 120);
  assert.equal(ok.data.gapMaxSeconds, 300);
  assert.equal(ok.data.perDomainGapSeconds, 60);
  assert.equal(ok.data.warmup, true);

  assert.equal(campaignSchema.safeParse({ name: "Hiring", dailyLimit: 500 }).success, false);
  assert.equal(campaignSchema.safeParse({ name: "Hiring", gapMinSeconds: 10 }).success, false);
  const badGap = parseInput(campaignSchema, {
    name: "Hiring",
    gapMinSeconds: 300,
    gapMaxSeconds: 120,
  });
  assert.equal(badGap.fields.gapMaxSeconds, "Max gap must be at least the min gap.");
});

test("import schema caps paste size and rejects unknown fields", () => {
  assert.equal(importSchema.safeParse({ text: "a@x.com" }).success, true);
  assert.equal(importSchema.safeParse({ text: "" }).success, false);
  assert.equal(importSchema.safeParse({ text: "a@x.com", extra: 1 }).success, false);
});

test("test send schema defaults to 1 and caps at 5", () => {
  assert.equal(testSendSchema.parse({}).count, 1);
  assert.equal(testSendSchema.parse({ count: 5 }).count, 5);
  assert.equal(testSendSchema.safeParse({ count: 6 }).success, false);
  assert.equal(testSendSchema.safeParse({ count: 0 }).success, false);
  assert.equal(testSendSchema.safeParse({ count: 1, extra: true }).success, false);
});
