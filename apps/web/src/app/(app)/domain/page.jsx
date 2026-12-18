import { prisma } from "@coldfire/db";
import {
  dnsRecordGuide,
  normalizeSelector,
  senderDomainFromAddress,
} from "@coldfire/core";
import DomainGateView from "@/components/domain/DomainGateView";
import { getEnv } from "@/lib/env";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Domain - Coldfire" };

const CHECKS = [
  { key: "domain", label: "Sending domain" },
  { key: "spf", label: "SPF record" },
  { key: "dkim", label: "DKIM record" },
  { key: "dmarc", label: "DMARC record" },
];

// Phase 8: DNS gate screen for the sender domain from MAIL_FROM.
export default async function DomainPage() {
  const user = await requireUser();
  const { mailFrom, mailTestMode, dkimSelector } = getEnv();
  const domain = senderDomainFromAddress(mailFrom);
  const selector = normalizeSelector(dkimSelector);

  const saved = domain
    ? await prisma.domainCheck.findUnique({
        where: { userId_domain: { userId: user.id, domain } },
        select: { ok: true, spf: true, dkim: true, dmarc: true, checkedAt: true },
      })
    : null;

  let initialGate = null;
  if (saved) {
    const passed = { domain: saved.ok && Boolean(domain), spf: saved.spf, dkim: saved.dkim, dmarc: saved.dmarc };
    const checks = CHECKS.map((item) => ({
      key: item.key,
      label: item.label,
      status: passed[item.key] ? "pass" : "fail",
      detail: passed[item.key]
        ? "Passed on the last check."
        : "Failed on the last check. Press Check DNS for the current detail.",
    }));
    initialGate = {
      domain,
      ok: saved.ok,
      checkedAt: saved.checkedAt.toISOString(),
      checks,
      missing: checks.filter((item) => item.status === "fail").map((item) => item.key),
    };
  }

  return (
    <DomainGateView
      domain={domain}
      selector={selector}
      guide={dnsRecordGuide(domain, selector)}
      initialGate={initialGate}
      testMode={mailTestMode}
    />
  );
}
