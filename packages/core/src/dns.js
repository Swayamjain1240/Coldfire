// DNS gate rules for the sending domain. Pure functions only.
// The web server reads public TXT/CNAME records with Node's built-in resolver.
// No new external API, account or key.

export const DNS_GATE_KEYS = Object.freeze({
  DOMAIN: "domain",
  SPF: "spf",
  DKIM: "dkim",
  DMARC: "dmarc",
});

const FREE_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.in",
  "ymail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "zoho.com",
  "gmx.com",
  "mail.com",
  "yandex.com",
]);

const DOMAIN_RE =
  /^(?=.{4,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;
const SELECTOR_RE = /^[a-z0-9-]{1,63}$/;

export function normalizeDomain(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.$/, "");
}

export function isValidDomain(value) {
  return DOMAIN_RE.test(normalizeDomain(value));
}

export function normalizeSelector(value) {
  const selector = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!SELECTOR_RE.test(selector)) return "resend";
  return selector;
}

export function isFreeMailDomain(domain) {
  return FREE_MAIL_DOMAINS.has(normalizeDomain(domain));
}

// Pull the domain out of "Name <user@mail.example.com>" or "user@mail.example.com".
export function senderDomainFromAddress(from) {
  const raw = String(from ?? "").trim();
  const angle = raw.match(/<([^>]+)>/);
  const address = (angle ? angle[1] : raw).trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at <= 0 || at >= address.length - 1) return "";
  return normalizeDomain(address.slice(at + 1));
}

function result(key, label, ok, detail) {
  return { key, label, status: ok ? "pass" : "fail", detail };
}

export function checkSpfRecord(records = []) {
  const list = Array.isArray(records) ? records : [];
  const record = list.find((value) => /^v=spf1(\s|$)/i.test(String(value).trim()));
  if (!record) {
    return {
      ok: false,
      record: "",
      detail: "No SPF record found. Add v=spf1 include:_spf.resend.com ~all.",
    };
  }
  const tokens = String(record).trim().split(/\s+/);
  const allowAll = tokens.some((token) => {
    const lower = token.toLowerCase();
    return lower === "all" || lower === "+all";
  });
  if (allowAll) {
    return {
      ok: false,
      record,
      detail: "SPF allows every sender (all). Use ~all or -all and list your provider.",
    };
  }
  const hasMechanism = tokens
    .slice(1)
    .some((token) =>
      /^(?:\+|-|~|\?)?(?:include:|a(?::|$)|mx(?::|$)|ip4:|ip6:|ptr(?::|$)|exists:|redirect=)/i.test(
        token,
      ),
    );
  if (!hasMechanism) {
    return {
      ok: false,
      record,
      detail: "SPF lists no allowed sender. Add include:_spf.resend.com.",
    };
  }
  const providerListed = /_spf\.resend\.com|spf\.resend\.com/i.test(record);
  return {
    ok: true,
    record,
    detail: providerListed
      ? "SPF record found and lists the mail provider."
      : "SPF record found. Add include:_spf.resend.com if Resend sends the mail.",
  };
}

export function checkDkimRecord(records = [], { cname = "" } = {}) {
  const list = Array.isArray(records) ? records : [];
  const cnameValue = String(cname ?? "").trim();
  const record = list.find((value) => /v=DKIM1/i.test(String(value)));
  if (record) {
    const pubKey = String(record).match(/(?:^|;)\s*p=([A-Za-z0-9+/=]+)/);
    if (pubKey && pubKey[1].length >= 16) {
      return { ok: true, record, detail: "DKIM record found and has a public key." };
    }
    return {
      ok: false,
      record,
      detail: "DKIM record has no valid public key (p=). Copy the full record from your provider.",
    };
  }
  if (cnameValue) {
    return {
      ok: true,
      record: `CNAME ${cnameValue}`,
      detail: "DKIM CNAME record found.",
    };
  }
  return {
    ok: false,
    record: "",
    detail: "No DKIM record found. Add the DKIM record from your mail provider.",
  };
}

export function parseDmarcTags(record) {
  const tags = {};
  for (const part of String(record ?? "").split(";")) {
    const chunk = part.trim();
    if (!chunk) continue;
    const eq = chunk.indexOf("=");
    if (eq <= 0) continue;
    const key = chunk.slice(0, eq).trim().toLowerCase();
    const value = chunk.slice(eq + 1).trim();
    if (key) tags[key] = value;
  }
  return tags;
}

export function checkDmarcRecord(records = []) {
  const list = Array.isArray(records) ? records : [];
  const record = list.find((value) => /^v=DMARC1\s*;/i.test(String(value).trim()));
  if (!record) {
    return {
      ok: false,
      policy: "",
      record: "",
      detail: "No DMARC record found. Add v=DMARC1; p=none; rua=mailto:dmarc@your-domain.",
    };
  }
  const tags = parseDmarcTags(record);
  const policy = String(tags.p ?? "").toLowerCase();
  if (!["none", "quarantine", "reject"].includes(policy)) {
    return {
      ok: false,
      policy,
      record,
      detail: "DMARC policy must be none, quarantine or reject.",
    };
  }
  if (!tags.rua) {
    return {
      ok: false,
      policy,
      record,
      detail: "DMARC record needs a reporting address: add rua=mailto:dmarc@your-domain.",
    };
  }
  return {
    ok: true,
    policy,
    record,
    detail: `DMARC record found (p=${policy}) with a reporting address.`,
  };
}

export function checkDnsGate({
  domain,
  spf = [],
  dkim = [],
  dmarc = [],
  dkimCname = "",
  selector = "resend",
  lookupError = "",
} = {}) {
  const clean = normalizeDomain(domain);
  const dkimSelector = normalizeSelector(selector);
  const failedLookup = lookupError ? `DNS lookup failed (${lookupError}). Check the domain and your connection.` : "";

  const checks = [];

  if (!isValidDomain(clean)) {
    checks.push(result(DNS_GATE_KEYS.DOMAIN, "Sending domain", false, "Enter a real domain like mail.yourdomain.com."));
  } else if (isFreeMailDomain(clean)) {
    checks.push(
      result(
        DNS_GATE_KEYS.DOMAIN,
        "Sending domain",
        false,
        "Use your own domain, not a free mailbox like gmail.com.",
      ),
    );
  } else {
    checks.push(result(DNS_GATE_KEYS.DOMAIN, "Sending domain", true, `${clean} is a real domain.`));
  }

  const spfCheck = checkSpfRecord(spf);
  checks.push(
    result(
      DNS_GATE_KEYS.SPF,
      "SPF record",
      spfCheck.ok,
      !spfCheck.ok && failedLookup && !spfCheck.record ? failedLookup : spfCheck.detail,
    ),
  );

  const dkimCheck = checkDkimRecord(dkim, { cname: dkimCname });
  checks.push(
    result(
      DNS_GATE_KEYS.DKIM,
      "DKIM record",
      dkimCheck.ok,
      !dkimCheck.ok && failedLookup && !dkimCheck.record
        ? `${failedLookup} Look for ${dkimSelector}._domainkey.${clean}.`
        : dkimCheck.detail,
    ),
  );

  const dmarcCheck = checkDmarcRecord(dmarc);
  checks.push(
    result(
      DNS_GATE_KEYS.DMARC,
      "DMARC record",
      dmarcCheck.ok,
      !dmarcCheck.ok && failedLookup && !dmarcCheck.record ? failedLookup : dmarcCheck.detail,
    ),
  );

  const missing = checks.filter((item) => item.status === "fail").map((item) => item.key);
  return {
    domain: clean,
    ok: missing.length === 0,
    checks,
    missing,
    dmarcPolicy: dmarcCheck.policy || null,
  };
}

// Plain record guide for the Domain screen.
export function dnsRecordGuide(domain, selector = "resend") {
  const clean = normalizeDomain(domain) || "yourdomain.com";
  const dkimSelector = normalizeSelector(selector);
  return [
    {
      key: DNS_GATE_KEYS.SPF,
      label: "SPF record",
      name: "@",
      type: "TXT",
      value: "v=spf1 include:_spf.resend.com ~all",
      note: "Lists your mail provider as an allowed sender.",
    },
    {
      key: DNS_GATE_KEYS.DKIM,
      label: "DKIM record",
      name: `${dkimSelector}._domainkey`,
      type: "TXT or CNAME",
      value: "Copy the DKIM record from your mail provider dashboard.",
      note: "Signs every mail from your domain.",
    },
    {
      key: DNS_GATE_KEYS.DMARC,
      label: "DMARC record",
      name: "_dmarc",
      type: "TXT",
      value: `v=DMARC1; p=none; rua=mailto:dmarc@${clean}`,
      note: "Starts at p=none with reports. Move to p=quarantine later.",
    },
  ];
}
