import test from "node:test";
import assert from "node:assert/strict";
import {
  REMOVE_REASONS,
  badRowsToCsv,
  cleanImport,
  isRoleAddress,
  isValidEmail,
  parseImportLine,
} from "../src/cleaner.js";

test("parseImportLine reads the documented formats", () => {
  assert.deepEqual(parseImportLine("Alice@Acme.com"), {
    email: "alice@acme.com",
    name: "",
    company: "",
  });
  assert.deepEqual(parseImportLine("alice@acme.com, Alice Rao, Acme"), {
    email: "alice@acme.com",
    name: "Alice Rao",
    company: "Acme",
  });
  assert.deepEqual(parseImportLine("Bob | Beta | bob@beta.io"), {
    email: "bob@beta.io",
    name: "Bob",
    company: "Beta",
  });
  assert.deepEqual(parseImportLine("Carol <carol@gamma.org>"), {
    email: "carol@gamma.org",
    name: "Carol",
    company: "",
  });
});

test("email and role rules", () => {
  assert.equal(isValidEmail("a.b+tag@sub.example.co"), true);
  assert.equal(isValidEmail("no-at-sign"), false);
  assert.equal(isValidEmail("a@b"), false);
  assert.equal(isValidEmail("a..b@x.com"), false);
  assert.equal(isRoleAddress("info@acme.com"), true);
  assert.equal(isRoleAddress("noreply@acme.com"), true);
  assert.equal(isRoleAddress("hr@acme.com"), false);
  assert.equal(isRoleAddress("careers@acme.com"), false);
});

test("cleanImport keeps good rows and explains removed rows", () => {
  const text = [
    "alice@acme.com, Alice, Acme",
    "not-an-email",
    "alice@acme.com",
    "info@delta.com",
    "blocked@delta.com",
    "Bob <bob@beta.io>",
    "",
  ].join("\n");

  const report = cleanImport(text, {
    suppressed: ["blocked@delta.com"],
    existing: [],
  });

  assert.equal(report.total, 6);
  assert.equal(report.overLimit, 0);
  assert.deepEqual(
    report.accepted.map((row) => row.email),
    ["alice@acme.com", "bob@beta.io"],
  );
  assert.equal(report.accepted[0].name, "Alice");
  assert.equal(report.accepted[0].company, "Acme");
  assert.deepEqual(report.counts.byReason, {
    INVALID: 1,
    DUPLICATE: 1,
    SUPPRESSED: 1,
    ROLE_ADDRESS: 1,
  });
  const reasons = report.removed.map((row) => row.reason);
  assert.deepEqual(reasons, [
    REMOVE_REASONS.INVALID,
    REMOVE_REASONS.DUPLICATE,
    REMOVE_REASONS.ROLE_ADDRESS,
    REMOVE_REASONS.SUPPRESSED,
  ]);
});

test("emails already in the campaign are duplicates", () => {
  const report = cleanImport("alice@acme.com\nnew@acme.com", {
    existing: ["ALICE@acme.com"],
  });
  assert.equal(report.accepted.length, 1);
  assert.equal(report.accepted[0].email, "new@acme.com");
  assert.equal(report.counts.byReason.DUPLICATE, 1);
});

test("rows above maxRows are reported, not processed", () => {
  const text = "a@x.com\nb@x.com\nc@x.com";
  const report = cleanImport(text, { maxRows: 2 });
  assert.equal(report.total, 2);
  assert.equal(report.overLimit, 1);
  assert.equal(report.accepted.length, 2);
});

test("CSV export escapes cells and blocks formulas", () => {
  const csv = badRowsToCsv([
    { line: 1, reason: "INVALID", email: "=1+1", raw: '=cmd|"x", y' },
  ]);
  const lines = csv.trim().split("\n");
  assert.equal(lines[0], "line,reason,email,raw");
  assert.ok(lines[1].includes("'=1+1"));
  assert.ok(lines[1].includes('"\'=cmd|""x"", y"'));
});
