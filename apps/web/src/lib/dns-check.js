import { Resolver } from "node:dns/promises";
import {
  checkDnsGate,
  isValidDomain,
  normalizeDomain,
  normalizeSelector,
  senderDomainFromAddress,
} from "@coldfire/core";

// DNS gate lookup for the sending domain. Runs on the web server only.
// Uses Node's built-in DNS resolver: no external API, account or key.
// Timeouts and parallel lookups keep a check fast.

const LOOKUP_TIMEOUT_MS = 3000;
const MISSING_RECORD_CODES = new Set(["ENODATA", "ENOTFOUND", "NOTFOUND", "NODATA"]);

async function safeQuery(resolver, method, name) {
  try {
    const rows = await resolver[method](name);
    const values = (Array.isArray(rows) ? rows : []).map((row) =>
      method === "resolveTxt"
        ? Array.isArray(row)
          ? row.join("")
          : String(row)
        : String(row),
    );
    return { values, error: "" };
  } catch (error) {
    const code = String(error?.code ?? "DNS_ERROR").toUpperCase();
    if (MISSING_RECORD_CODES.has(code)) return { values: [], error: "" };
    return { values: [], error: code };
  }
}

export async function runDomainCheck({
  domain,
  selector = "resend",
  timeoutMs = LOOKUP_TIMEOUT_MS,
  resolver = null,
} = {}) {
  const clean = normalizeDomain(domain);
  const dkimSelector = normalizeSelector(selector);
  const checkedAt = new Date().toISOString();

  if (!isValidDomain(clean)) {
    return { ...checkDnsGate({ domain: clean, selector: dkimSelector }), checkedAt };
  }

  const r = resolver ?? new Resolver({ timeout: timeoutMs, tries: 1 });
  const dkimName = `${dkimSelector}._domainkey.${clean}`;
  const [spfRes, dkimRes, dmarcRes, dkimCnameRes] = await Promise.all([
    safeQuery(r, "resolveTxt", clean),
    safeQuery(r, "resolveTxt", dkimName),
    safeQuery(r, "resolveTxt", `_dmarc.${clean}`),
    safeQuery(r, "resolveCname", dkimName),
  ]);

  const lookupError = spfRes.error || dkimRes.error || dmarcRes.error || dkimCnameRes.error || "";
  const gate = checkDnsGate({
    domain: clean,
    spf: spfRes.values,
    dkim: dkimRes.values,
    dmarc: dmarcRes.values,
    dkimCname: dkimCnameRes.values[0] ?? "",
    selector: dkimSelector,
    lookupError,
  });
  return { ...gate, checkedAt };
}

// Live send gate: sender domain comes from MAIL_FROM.
export async function checkSenderDomainGate({ env, checkDomain = runDomainCheck } = {}) {
  const domain = senderDomainFromAddress(env?.mailFrom);
  if (!domain) {
    return {
      domain: "",
      ok: false,
      checks: [],
      missing: ["mail_from"],
      dmarcPolicy: null,
      checkedAt: new Date().toISOString(),
    };
  }
  return checkDomain({ domain, selector: env?.dkimSelector ?? "resend" });
}
