import test from "node:test";
import assert from "node:assert/strict";
import {
  REPLY_LABELS,
  buildFollowUpMail,
  canSendFollowUp,
  classifyReply,
  detectAutoReply,
  detectOptOut,
  followUpIdempotencyKey,
  followUpSubject,
  replyFromAddress,
} from "../src/replies.js";
import { runMailChecks } from "../src/checks.js";
import {
  followUpStopSchema,
  replyLabelSchema,
  replyListSchema,
  replyUpdateSchema,
} from "../src/validators.js";

const profile = {
  fullName: "Asha Rao",
  roleTitle: "Frontend Developer",
  company: "Freelance",
  introText: "I build fast web apps and care about clean UI.",
  postalAddress: "12 MG Road, Pune 411001",
  optOutLine: "Reply STOP to opt out.",
};

const contact = { email: "priya@acme.com", name: "Priya Sharma", company: "Acme" };

test("reply labels fit the five buckets", () => {
  assert.deepEqual(Object.values(REPLY_LABELS).sort(), [
    "AUTO_REPLY",
    "INTERESTED",
    "NO",
    "NOT_NOW",
    "UNCLEAR",
  ]);
});

test("auto-replies are detected from headers and text", () => {
  assert.equal(detectAutoReply({ subject: "Automatic reply: Quick intro", text: "I am away." }), true);
  assert.equal(detectAutoReply({ subject: "Out of office", text: "Back next week." }), true);
  assert.equal(detectAutoReply({ headers: { "Auto-Submitted": "auto-replied" } }), true);
  assert.equal(detectAutoReply({ subject: "Re: Quick intro", text: "Let us talk." }), false);
  assert.equal(classifyReply({ subject: "Automatic reply", text: "I am interested." }), REPLY_LABELS.AUTO_REPLY);
});

test("classification keeps no, not now and interested apart", () => {
  assert.equal(classifyReply({ text: "I am not interested. Thanks." }), REPLY_LABELS.NO);
  assert.equal(classifyReply({ text: "No, thank you." }), REPLY_LABELS.NO);
  assert.equal(classifyReply({ text: "The position is already filled." }), REPLY_LABELS.NO);
  assert.equal(classifyReply({ text: "Not right now. Let us talk next quarter." }), REPLY_LABELS.NOT_NOW);
  assert.equal(classifyReply({ text: "Please keep my resume for future openings." }), REPLY_LABELS.NOT_NOW);
  assert.equal(classifyReply({ text: "I am interested. Can we schedule a call?" }), REPLY_LABELS.INTERESTED);
  assert.equal(classifyReply({ text: "Tell me more about the role." }), REPLY_LABELS.INTERESTED);
  assert.equal(classifyReply({ text: "I saw your mail for the first time today." }), REPLY_LABELS.UNCLEAR);
});

test("opt-out words are detected", () => {
  for (const text of ["STOP", "Please unsubscribe me.", "Remove me from your list.", "Do not contact me again."]) {
    assert.equal(detectOptOut(text), true);
  }
  assert.equal(detectOptOut("I would like to chat."), false);
  assert.equal(detectOptOut("I stopped by your website."), false);
});

test("reply address parsing handles names and angle brackets", () => {
  assert.equal(replyFromAddress("Priya Sharma <Priya@Acme.com>"), "priya@acme.com");
  assert.equal(replyFromAddress(" hr@acme.com "), "hr@acme.com");
});

test("follow-up subject and body pass the mail checks", () => {
  assert.equal(followUpSubject("Quick intro"), "Following up: Quick intro");
  assert.equal(followUpSubject("Re: Quick intro"), "Following up: Quick intro");
  assert.equal(followUpSubject("x".repeat(200)).length, 120);

  const mail = buildFollowUpMail({ profile, contact, originalSubject: "Quick intro" });
  assert.ok(mail.text.startsWith("Hi Priya,"));
  assert.ok(mail.text.includes("Acme"));
  const verdict = runMailChecks({ mail: { subject: mail.subject, body: mail.text }, profile, contact });
  assert.deepEqual(verdict, { ok: true, issues: [] });

  const noCompany = buildFollowUpMail({ profile, contact: { ...contact, company: null } });
  const verdict2 = runMailChecks({ mail: { subject: noCompany.subject, body: noCompany.text }, profile, contact });
  assert.equal(verdict2.ok, true);
});

test("follow-up eligibility stops on reply, suppress, pause and max two mails", () => {
  const base = { message: { status: "DELIVERED", isFollowUp: false }, campaignStatus: "SENDING" };
  assert.deepEqual(canSendFollowUp(base), { eligible: true, reason: "OK" });
  assert.equal(canSendFollowUp({ ...base, suppressed: true }).reason, "SUPPRESSED");
  assert.equal(canSendFollowUp({ ...base, campaignStatus: "PAUSED" }).reason, "CAMPAIGN_PAUSED");
  assert.equal(canSendFollowUp({ ...base, message: { ...base.message, repliedAt: new Date() } }).reason, "REPLIED");
  assert.equal(canSendFollowUp({ ...base, message: { ...base.message, isFollowUp: true } }).reason, "MAX_TWO_MAILS");
  assert.equal(canSendFollowUp({ ...base, message: { ...base.message, followUpDisabled: true } }).reason, "FOLLOWUP_DISABLED");
  assert.equal(canSendFollowUp({ ...base, message: { ...base.message, followUpSentAt: new Date() } }).reason, "ALREADY_SENT");
  assert.equal(canSendFollowUp({ ...base, message: { ...base.message, status: "REPLIED" } }).reason, "STATUS_REPLIED");
  assert.equal(followUpIdempotencyKey("c1", "k1"), "followup:c1:k1");
});

test("reply schemas accept valid labels and reject bad input", () => {
  assert.equal(replyUpdateSchema.safeParse({ label: "INTERESTED" }).success, true);
  assert.equal(replyUpdateSchema.safeParse({ label: "BAD" }).success, false);
  assert.equal(replyUpdateSchema.safeParse({ label: "NO", x: 1 }).success, false);
  assert.equal(replyLabelSchema.safeParse("UNCLEAR").success, true);
  assert.equal(replyListSchema.parse({}).limit, 20);
  assert.equal(replyListSchema.parse({ limit: "10", label: "NO" }).limit, 10);
  assert.equal(replyListSchema.safeParse({ limit: 0 }).success, false);
  assert.equal(followUpStopSchema.safeParse({ stop: true }).success, true);
  assert.equal(followUpStopSchema.safeParse({ stop: false }).success, false);
});
