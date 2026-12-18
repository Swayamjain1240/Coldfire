import test from "node:test";
import assert from "node:assert/strict";
import { collectUserAddresses, deleteAccount } from "./account.js";

function fakePrisma() {
  const state = { created: [], audit: [], deletedUser: null };
  const tx = {
    doNotContact: {
      async createMany({ data, skipDuplicates }) {
        assert.equal(skipDuplicates, true);
        state.created.push(...data);
        return { count: data.length };
      },
    },
    auditLog: {
      async create({ data }) {
        state.audit.push(data);
        return { id: "audit-1" };
      },
    },
    user: {
      async delete({ where }) {
        state.deletedUser = where.id;
        return { id: where.id };
      },
    },
  };
  const prisma = {
    contact: {
      async findMany() {
        return [{ email: "Alice@Example.com" }, { email: "alice@example.com" }, { email: "" }];
      },
      async count() {
        return 2;
      },
    },
    suppressionEntry: {
      async findMany() {
        return [{ email: "optout@example.com" }];
      },
      async count() {
        return 1;
      },
    },
    reply: {
      async findMany() {
        return [{ fromEmail: "REPLY@example.com" }];
      },
      async count() {
        return 1;
      },
    },
    campaign: { async count() { return 1; } },
    message: { async count() { return 3; } },
    domainCheck: { async count() { return 1; } },
    mailbox: { async count() { return 0; } },
    async $transaction(fn) {
      return fn(tx);
    },
  };
  return { prisma, state };
}

test("collectUserAddresses dedupes, lowercases and includes the account email", async () => {
  const { prisma } = fakePrisma();
  const emails = await collectUserAddresses({
    prisma,
    userId: "user-1",
    userEmail: "Owner@Example.com",
  });
  assert.deepEqual(emails, [
    "alice@example.com",
    "optout@example.com",
    "owner@example.com",
    "reply@example.com",
  ]);
});

test("deleteAccount adds do-not-contact rows, audits, deletes the user and resumes", async () => {
  const { prisma, state } = fakePrisma();
  let resumeUser = null;
  const result = await deleteAccount({
    prisma,
    userId: "user-1",
    userEmail: "owner@example.com",
    deleteResumes: async (id) => {
      resumeUser = id;
    },
  });

  assert.equal(result.deleted, true);
  assert.equal(result.addresses, 4);
  assert.equal(result.doNotContactAdded, 4);
  assert.deepEqual(
    state.created.map((row) => row.email),
    ["alice@example.com", "optout@example.com", "owner@example.com", "reply@example.com"],
  );
  assert.equal(state.created.every((row) => row.reason === "ACCOUNT_DELETED"), true);
  assert.equal(state.audit.length, 1);
  assert.equal(state.audit[0].action, "ACCOUNT_DELETED");
  assert.equal(state.audit[0].userId, null);
  assert.equal(state.audit[0].meta.deletedUserId, "user-1");
  assert.equal(state.audit[0].meta.doNotContactAdded, 4);
  assert.equal(state.audit[0].meta.counts.messages, 3);
  assert.equal(state.deletedUser, "user-1");
  assert.equal(resumeUser, "user-1");
});
