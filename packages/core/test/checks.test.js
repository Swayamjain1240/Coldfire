import test from "node:test";
import assert from "node:assert/strict";
import {
  CHECK_CODES,
  MAIL_LIMITS,
  mailSimilarityKey,
  runMailChecks,
} from "../src/checks.js";
import { generateSchema, messageEditSchema } from "../src/validators.js";
import { canTransition, MESSAGE_STATES } from "../src/states.js";

const profile = {
  fullName: "Asha Rao",
  roleTitle: "Frontend Developer",
  company: "Freelance",
  introText: "I build fast web apps and care about clean UI.",
  postalAddress: "12 MG Road, Pune 411001",
  optOutLine: "Reply STOP to opt out.",
};

const contact = { email: "priya@acme.com", name: "Priya Sharma", company: "Acme" };

function goodMail(overrides = {}) {
  return {
    subject: "Quick intro",
    body: [
      "Hi Priya,",
      "",
      "I build fast web apps and care about clean UI.",
      "",
      "Asha Rao",
      "12 MG Road, Pune 411001",
      "Reply STOP to opt out.",
    ].join("\n"),
    usedFacts: ["Frontend Developer"],
    ...overrides,
  };
}

test("a clean mail passes every check", () => {
  const result = runMailChecks({ mail: goodMail(), profile, contact });
  assert.deepEqual(result, { ok: true, issues: [] });
});

test("missing footer parts fail with FOOTER", () => {
  const mail = goodMail({ body: "Hi Priya,\n\nI build fast web apps and care about clean UI." });
  const codes = runMailChecks({ mail, profile, contact }).issues.map((i) => i.code);
  assert.ok(codes.includes(CHECK_CODES.FOOTER));
});

test("invented numbers and banned claims fail", () => {
  const withNumber = goodMail({
    body: goodMail().body.replace("care about clean UI.", "cut delivery time by 40%."),
  });
  const numberIssues = runMailChecks({ mail: withNumber, profile, contact }).issues;
  assert.ok(numberIssues.some((i) => i.code === CHECK_CODES.NUMBER));

  const withSalary = goodMail({
    body: goodMail().body.replace("care about clean UI.", "My salary is open."),
  });
  const claimIssues = runMailChecks({ mail: withSalary, profile, contact }).issues;
  assert.ok(claimIssues.some((i) => i.code === CHECK_CODES.BANNED_CLAIM));

  // A number that is in the profile is allowed.
  const profileWithNumber = { ...profile, introText: "I built a service for 5000 users." };
  const okMail = goodMail({
    body: goodMail().body.replace("I build fast web apps and care about clean UI.", "I built a service for 5000 users."),
  });
  assert.equal(runMailChecks({ mail: okMail, profile: profileWithNumber, contact }).ok, true);
});

test("placeholders, CRLF in subject, bad greeting and too many links fail", () => {
  const placeholder = runMailChecks({
    mail: goodMail({ body: "Hi Priya,\n\nHello [Company], I build fast web apps and care about clean UI.\n\nAsha Rao\n12 MG Road, Pune 411001\nReply STOP to opt out." }),
    profile,
    contact,
  });
  assert.ok(placeholder.issues.some((i) => i.code === CHECK_CODES.PLACEHOLDER));

  const crlf = runMailChecks({
    mail: goodMail({ subject: "Quick\nintro" }),
    profile,
    contact,
  });
  assert.ok(crlf.issues.some((i) => i.code === CHECK_CODES.CRLF));

  const greeting = runMailChecks({
    mail: goodMail({ body: goodMail().body.replace("Hi Priya,", "Hello,") }),
    profile,
    contact,
  });
  assert.ok(greeting.issues.some((i) => i.code === CHECK_CODES.GREETING));

  const links = goodMail({
    body: goodMail().body.replace(
      "care about clean UI.",
      "care about clean UI. https://a.example https://b.example https://c.example",
    ),
  });
  const linkIssues = runMailChecks({ mail: links, profile, contact }).issues;
  assert.ok(linkIssues.some((i) => i.code === CHECK_CODES.LINK));

  const shortLink = goodMail({
    body: goodMail().body.replace("care about clean UI.", "care about clean UI. https://bit.ly/abc"),
  });
  const shortIssues = runMailChecks({ mail: shortLink, profile, contact }).issues;
  assert.ok(shortIssues.some((i) => i.code === CHECK_CODES.LINK));
});

test("usedFacts must come from the profile or contact data", () => {
  const bad = runMailChecks({
    mail: goodMail({ usedFacts: ["I worked at Google"] }),
    profile,
    contact,
  });
  assert.ok(bad.issues.some((i) => i.code === CHECK_CODES.USED_FACTS));

  const badShape = runMailChecks({
    mail: goodMail({ usedFacts: "Acme" }),
    profile,
    contact,
  });
  assert.ok(badShape.issues.some((i) => i.code === CHECK_CODES.USED_FACTS));
});

test("similarity key ignores name, company and punctuation", () => {
  const bodyA = "Hi Priya,\n\nI build fast web apps and care about clean UI.\n\nAsha Rao";
  const bodyB = "Hi Rohan,\n\nI build fast web apps and care about clean UI.\n\nAsha Rao";
  const keyA = mailSimilarityKey({ body: bodyA, contact: { name: "Priya Sharma", company: "Acme" } });
  const keyB = mailSimilarityKey({ body: bodyB, contact: { name: "Rohan Das", company: "Beta" } });
  assert.equal(keyA, keyB);

  const similar = runMailChecks({
    mail: goodMail(),
    profile,
    contact,
    existingKeys: [mailSimilarityKey({ body: goodMail().body, contact })],
  });
  assert.ok(similar.issues.some((i) => i.code === CHECK_CODES.SIMILAR));
});

test("body length limits apply", () => {
  const tiny = runMailChecks({ mail: goodMail({ body: "Hi Priya, too short." }), profile, contact });
  assert.ok(tiny.issues.some((i) => i.code === CHECK_CODES.LENGTH));

  const huge = runMailChecks({
    mail: goodMail({ body: "Hi Priya, " + "x".repeat(MAIL_LIMITS.BODY_MAX) }),
    profile,
    contact,
  });
  assert.ok(huge.issues.some((i) => i.code === CHECK_CODES.LENGTH));
});

test("draft states include NEEDS_REVIEW and allowed moves", () => {
  assert.equal(MESSAGE_STATES.NEEDS_REVIEW, "NEEDS_REVIEW");
  assert.equal(canTransition("DRAFT", "NEEDS_REVIEW"), true);
  assert.equal(canTransition("NEEDS_REVIEW", "APPROVED"), true);
  assert.equal(canTransition("NEEDS_REVIEW", "DRAFT"), true);
  assert.equal(canTransition("NEEDS_REVIEW", "QUEUED"), false);
  assert.equal(canTransition("APPROVED", "SENT"), false);
});

test("generate and edit schemas apply safe limits", () => {
  assert.equal(generateSchema.parse({}).limit, 50);
  assert.equal(generateSchema.parse({ limit: 200 }).limit, 200);
  for (const bad of [{ limit: 0 }, { limit: 201 }, { limit: "10" }, { limit: 10, x: 1 }]) {
    assert.equal(generateSchema.safeParse(bad).success, false);
  }
  assert.equal(messageEditSchema.safeParse({ subject: "Hi", body: "Body" }).success, true);
  assert.equal(messageEditSchema.safeParse({ subject: "Hi\nThere", body: "Body" }).success, false);
  assert.equal(messageEditSchema.safeParse({ subject: "Hi", body: "Body", status: "APPROVED" }).success, false);
});
