import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

// Read-only IMAP adapter for replies. Worker only.
// - Opens INBOX read-only and never changes flags or moves mail.
// - Fetches recent messages since a date, newest last.
// - No IMAP password or mail body is logged.
// - The client is created from env only when IMAP_HOST, IMAP_USER and IMAP_PASSWORD are set.

const DEFAULT_LOOKBACK_DAYS = 30;
const DEFAULT_LIMIT = 100;

function headerText(headers, name) {
  try {
    if (headers && typeof headers.get === "function") {
      return String(headers.get(name) ?? "");
    }
  } catch {
    // Ignore header parse errors.
  }
  return "";
}

export function createImapClientFromConfig({
  host,
  port = 993,
  user,
  password,
  lookbackDays = DEFAULT_LOOKBACK_DAYS,
  limit = DEFAULT_LIMIT,
} = {}) {
  if (!host || !user || !password) {
    throw new Error("IMAP client needs host, user and password.");
  }

  let activeClient = null;

  return {
    name: "imap",
    async listRecent({ since, limit: maxItems = limit } = {}) {
      const sinceDate =
        since instanceof Date && !Number.isNaN(since.getTime())
          ? since
          : new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);
      const client = new ImapFlow({
        host,
        port: Number(port) || 993,
        secure: Number(port) === 993 || Number(port) === 0,
        auth: { user, pass: password },
        logger: false,
        tls: { rejectUnauthorized: true },
        socketTimeout: 30000,
      });
      activeClient = client;
      await client.connect();
      try {
        const lock = await client.getMailboxLock("INBOX", { readOnly: true });
        try {
          const found = await client.search({ since: sinceDate }, { uid: true });
          const uids = (Array.isArray(found) ? found : [])
            .filter((uid) => Number.isFinite(Number(uid)))
            .sort((a, b) => Number(a) - Number(b))
            .slice(-Math.max(1, Number(maxItems) || DEFAULT_LIMIT));
          if (uids.length === 0) return [];

          const uidValidity = String(lock?.uidValidity ?? client.mailbox?.uidValidity ?? "0");
          const out = [];
          for await (const msg of client.fetch(uids.join(","), { uid: true, source: true, internalDate: true }, { uid: true })) {
            if (!msg?.source) continue;
            const parsed = await simpleParser(msg.source);
            const fromValue = parsed.from?.value?.[0]?.address ?? "";
            out.push({
              uid: msg.uid,
              uidValidity,
              from: fromValue,
              subject: String(parsed.subject ?? ""),
              text: String(parsed.text ?? ""),
              headers: {
                "auto-submitted": headerText(parsed.headers, "auto-submitted"),
                "x-autoreply": headerText(parsed.headers, "x-autoreply"),
                precedence: headerText(parsed.headers, "precedence"),
              },
              receivedAt: parsed.date ?? msg.internalDate ?? new Date(),
            });
          }
          return out;
        } finally {
          lock.release();
        }
      } finally {
        await client.logout().catch(() => {});
        activeClient = null;
      }
    },
    async close() {
      if (activeClient) {
        await activeClient.logout().catch(() => {});
        activeClient = null;
      }
    },
  };
}
