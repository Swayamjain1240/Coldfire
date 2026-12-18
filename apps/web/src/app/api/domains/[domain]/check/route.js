import { prisma } from "@coldfire/db";
import {
  AppError,
  ERROR_CODES,
  isValidDomain,
  normalizeDomain,
  ok,
} from "@coldfire/core";
import { route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { runDomainCheck } from "@/lib/dns-check";

// Phase 8: DNS gate check for a sending domain.
// Reads public TXT/CNAME records with Node's built-in resolver. No new external API.
// Auth required, per-user rate limit, result cached per user and domain, audit row written.
export const GET = route(
  async (request, { user, env, params }) => {
    const { domain: rawDomain } = await params;
    const domain = normalizeDomain(String(rawDomain ?? ""));
    if (!isValidDomain(domain)) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        "Enter a valid domain like mail.yourdomain.com.",
        { fields: { domain: "Enter a valid domain." } },
      );
    }

    const gate = await runDomainCheck({ domain, selector: env.dkimSelector });
    const byKey = Object.fromEntries(
      gate.checks.map((item) => [item.key, item.status === "pass"]),
    );
    const checkedAt = new Date(gate.checkedAt);
    const data = {
      ok: gate.ok,
      spf: Boolean(byKey.spf),
      dkim: Boolean(byKey.dkim),
      dmarc: Boolean(byKey.dmarc),
      checkedAt,
    };

    await prisma.domainCheck.upsert({
      where: { userId_domain: { userId: user.id, domain } },
      update: data,
      create: { userId: user.id, domain, ...data },
    });
    await audit(user.id, "DOMAIN_CHECKED", {
      domain,
      ok: gate.ok,
      missing: gate.missing,
    });

    return ok({ gate, testMode: env.mailTestMode });
  },
  {
    auth: "required",
    rateLimits: (request, { user }) => [
      { key: `domain-check:user:${user.id}`, limit: 20, windowSeconds: 60 },
    ],
  },
);
