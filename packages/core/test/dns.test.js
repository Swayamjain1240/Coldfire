import test from "node:test";
import assert from "node:assert/strict";
import {
  checkDkimRecord,
  checkDmarcRecord,
  checkDnsGate,
  checkSpfRecord,
  dnsRecordGuide,
  isFreeMailDomain,
  isValidDomain,
  normalizeDomain,
  normalizeSelector,
  parseDmarcTags,
  senderDomainFromAddress,
} from "../src/dns.js";

const DOMAIN = "mail.example.com";
const DKIM = "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA";

test("domain helpers parse addresses and validate domains", () => {
  assert.equal(senderDomainFromAddress("Coldfire <Hello@Mail.Example.com>"), DOMAIN);
  assert.equal(senderDomainFromAddress("user@mail.example.com"), DOMAIN);
  assert.equal(senderDomainFromAddress("not-an-email"), "");
  assert.equal(normalizeDomain(" Mail.Example.COM. "), DOMAIN);
  assert.equal(isValidDomain(DOMAIN), true);
  assert.equal(isValidDomain("bad_domain"), false);
  assert.equal(isValidDomain("-bad.example.com"), false);
  assert.equal(isValidDomain("localhost"), false);
  assert.equal(isFreeMailDomain("gmail.com"), true);
  assert.equal(isFreeMailDomain("mail.example.com"), false);
  assert.equal(normalizeSelector("Resend"), "resend");
  assert.equal(normalizeSelector("bad selector!"), "resend");
});

test("SPF check needs a provider mechanism and no allow-all", () => {
  assert.equal(checkSpfRecord([]).ok, false);
  assert.equal(checkSpfRecord(["v=spf1 include:_spf.resend.com ~all"]).ok, true);
  assert.equal(checkSpfRecord(["v=spf1 include:_spf.resend.com ~all"]).detail.includes("lists the mail provider"), true);
  assert.equal(checkSpfRecord(["v=spf1 +all"]).ok, false);
  assert.equal(checkSpfRecord(["v=spf1 all"]).ok, false);
  assert.equal(checkSpfRecord(["v=spf1 ~all"]).ok, false);
  assert.equal(checkSpfRecord(["google-site-verification=123"]).ok, false);
});

test("DKIM check accepts a public key or a CNAME target", () => {
  assert.equal(checkDkimRecord([DKIM]).ok, true);
  assert.equal(checkDkimRecord(["v=DKIM1; k=rsa"]).ok, false);
  assert.equal(checkDkimRecord([], { cname: "resend.domainkey.provider.test" }).ok, true);
  assert.equal(checkDkimRecord([]).ok, false);
});

test("DMARC check needs v=DMARC1, a valid policy and a reporting address", () => {
  assert.equal(checkDmarcRecord(["v=DMARC1; p=none; rua=mailto:dmarc@example.com"]).ok, true);
  assert.equal(checkDmarcRecord(["v=DMARC1; p=quarantine; rua=mailto:dmarc@example.com"]).ok, true);
  assert.equal(checkDmarcRecord(["v=DMARC1; p=none"]).ok, false);
  assert.equal(checkDmarcRecord(["v=DMARC1; p=bogus; rua=mailto:dmarc@example.com"]).ok, false);
  assert.equal(checkDmarcRecord([]).ok, false);
  assert.deepEqual(parseDmarcTags("v=DMARC1; p=none; rua=mailto:a@b.co"), {
    v: "DMARC1",
    p: "none",
    rua: "mailto:a@b.co",
  });
});

test("DNS gate passes only when domain, SPF, DKIM and DMARC all pass", () => {
  const spf = ["v=spf1 include:_spf.resend.com ~all"];
  const dkim = [DKIM];
  const dmarc = ["v=DMARC1; p=none; rua=mailto:dmarc@example.com"];

  const full = checkDnsGate({ domain: DOMAIN, spf, dkim, dmarc });
  assert.equal(full.ok, true);
  assert.deepEqual(full.missing, []);
  assert.equal(full.checks.length, 4);
  assert.equal(full.dmarcPolicy, "none");

  const missing = checkDnsGate({ domain: "gmail.com", spf: [], dkim: [], dmarc: [] });
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.missing, ["domain", "spf", "dkim", "dmarc"]);

  const noDkim = checkDnsGate({ domain: DOMAIN, spf, dkim: [], dmarc });
  assert.equal(noDkim.ok, false);
  assert.deepEqual(noDkim.missing, ["dkim"]);

  const cname = checkDnsGate({ domain: DOMAIN, spf, dkim: [], dmarc, dkimCname: "dkim.provider.test" });
  assert.equal(cname.ok, true);

  const lookup = checkDnsGate({ domain: DOMAIN, lookupError: "ETIMEOUT" });
  assert.equal(lookup.ok, false);
  assert.equal(lookup.checks[1].detail.includes("DNS lookup failed (ETIMEOUT)"), true);
});

test("record guide lists the three records with the domain", () => {
  const guide = dnsRecordGuide(DOMAIN, "resend");
  assert.deepEqual(guide.map((item) => item.key), ["spf", "dkim", "dmarc"]);
  assert.equal(guide[0].value.includes("include:_spf.resend.com"), true);
  assert.equal(guide[1].name, "resend._domainkey");
  assert.equal(guide[2].value.includes("dmarc@mail.example.com"), true);
});
