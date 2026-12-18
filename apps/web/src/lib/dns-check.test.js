import test from "node:test";
import assert from "node:assert/strict";
import { checkSenderDomainGate, runDomainCheck } from "./dns-check.js";

function fakeResolver({ txt = {}, cname = {}, errorFor = {} } = {}) {
  function lookup(map, name) {
    if (errorFor[name]) {
      const error = new Error("lookup failed");
      error.code = errorFor[name];
      throw error;
    }
    if (!(name in map)) {
      const error = new Error("no data");
      error.code = "ENODATA";
      throw error;
    }
    return map[name];
  }
  return {
    async resolveTxt(name) {
      return lookup(txt, name);
    },
    async resolveCname(name) {
      return lookup(cname, name);
    },
  };
}

const DKIM = "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA";

test("runDomainCheck passes with SPF, DKIM and DMARC records", async () => {
  const resolver = fakeResolver({
    txt: {
      "mail.example.com": [["v=spf1 include:_spf.resend.com ~all"]],
      "resend._domainkey.mail.example.com": [[DKIM]],
      "_dmarc.mail.example.com": [["v=DMARC1; p=none; rua=mailto:dmarc@mail.example.com"]],
    },
  });
  const gate = await runDomainCheck({ domain: "Mail.Example.com", resolver });
  assert.equal(gate.ok, true);
  assert.equal(gate.domain, "mail.example.com");
  assert.deepEqual(gate.missing, []);
  assert.equal(gate.checkedAt.length > 0, true);
});

test("runDomainCheck fails missing records and reports the keys", async () => {
  const resolver = fakeResolver({
    txt: { "mail.example.com": [["v=spf1 include:_spf.resend.com ~all"]] },
  });
  const gate = await runDomainCheck({ domain: "mail.example.com", resolver });
  assert.equal(gate.ok, false);
  assert.deepEqual(gate.missing, ["dkim", "dmarc"]);
});

test("runDomainCheck accepts a DKIM CNAME record", async () => {
  const resolver = fakeResolver({
    txt: {
      "mail.example.com": [["v=spf1 include:_spf.resend.com ~all"]],
      "_dmarc.mail.example.com": [["v=DMARC1; p=none; rua=mailto:dmarc@mail.example.com"]],
    },
    cname: { "resend._domainkey.mail.example.com": ["dkim.provider.test"] },
  });
  const gate = await runDomainCheck({ domain: "mail.example.com", resolver });
  assert.equal(gate.ok, true);
});

test("runDomainCheck fails a free mailbox domain and a bad domain without lookup", async () => {
  const resolver = fakeResolver({
    txt: {
      "gmail.com": [["v=spf1 include:_spf.resend.com ~all"]],
      "resend._domainkey.gmail.com": [[DKIM]],
      "_dmarc.gmail.com": [["v=DMARC1; p=none; rua=mailto:dmarc@gmail.com"]],
    },
  });
  const free = await runDomainCheck({ domain: "gmail.com", resolver });
  assert.equal(free.ok, false);
  assert.deepEqual(free.missing, ["domain"]);

  let called = false;
  const spy = {
    async resolveTxt() {
      called = true;
      return [];
    },
    async resolveCname() {
      called = true;
      return [];
    },
  };
  const bad = await runDomainCheck({ domain: "bad_domain", resolver: spy });
  assert.equal(bad.ok, false);
  assert.equal(called, false);
});

test("runDomainCheck reports a lookup error without leaking details", async () => {
  const resolver = fakeResolver({ errorFor: { "mail.example.com": "ETIMEOUT" } });
  const gate = await runDomainCheck({ domain: "mail.example.com", resolver });
  assert.equal(gate.ok, false);
  assert.equal(gate.checks[1].detail.includes("DNS lookup failed (ETIMEOUT)"), true);
});

test("checkSenderDomainGate reads the sender domain from MAIL_FROM", async () => {
  const empty = await checkSenderDomainGate({ env: { mailFrom: "", dkimSelector: "resend" } });
  assert.equal(empty.ok, false);
  assert.deepEqual(empty.missing, ["mail_from"]);

  const seen = [];
  const result = await checkSenderDomainGate({
    env: { mailFrom: "Coldfire <hello@mail.example.com>", dkimSelector: "resend" },
    checkDomain: async (args) => {
      seen.push(args);
      return { domain: args.domain, ok: false, checks: [], missing: ["spf"], checkedAt: "x" };
    },
  });
  assert.deepEqual(seen, [{ domain: "mail.example.com", selector: "resend" }]);
  assert.equal(result.ok, false);
  assert.deepEqual(result.missing, ["spf"]);
});
