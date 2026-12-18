"use client";

import { useState } from "react";
import { apiRequest } from "@/lib/client-api";

function formatDate(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date);
}

export default function DomainGateView({ domain = "", selector = "resend", guide = [], initialGate = null, testMode = true }) {
  const [gate, setGate] = useState(initialGate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const missing = gate?.missing ?? [];

  async function checkDns() {
    if (busy || !domain) return;
    setBusy(true);
    setError("");
    setNotice("");
    const result = await apiRequest(`/api/domains/${encodeURIComponent(domain)}/check`);
    setBusy(false);
    if (!result.ok) {
      setError(result.error?.message ?? "Could not check DNS. Try again.");
      return;
    }
    setGate(result.data.gate);
    setNotice(
      result.data.gate.ok
        ? "DNS gate passed. Live sending can start when the other checks pass."
        : `DNS gate failed. Fix: ${result.data.gate.missing.join(", ")}.`,
    );
  }

  const statusText = !gate ? "Not checked" : gate.ok ? "Pass" : "Needs records";
  const statusClass = !gate
    ? "border-slate-700 bg-slate-800/70 text-slate-300"
    : gate.ok
      ? "border-emerald-800 bg-emerald-950/60 text-emerald-200"
      : "border-amber-800 bg-amber-950/60 text-amber-200";

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col">
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Domain gate</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Check SPF, DKIM and DMARC for your sending domain before live mail. Test mode mail always
            goes to TEST_INBOX.
          </p>
        </div>
        <span className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${statusClass}`}>
          {statusText}
        </span>
      </header>

      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wide text-slate-400">Sending domain</p>
          <p className="truncate font-mono text-sm text-slate-100">
            {domain || "Set MAIL_FROM in .env, for example hello@mail.yourdomain.com"}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {testMode ? "Test mode is on." : "Live sending is on. Live sends need a passing DNS gate."} DKIM
            selector: <span className="font-mono">{selector}</span>
            {gate?.checkedAt ? ` · Last check ${formatDate(gate.checkedAt)} UTC` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={checkDns}
          disabled={busy || !domain}
          className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Checking..." : "Check DNS"}
        </button>
      </div>

      <section
        aria-label="DNS gate results"
        className="mt-3 flex min-h-0 flex-1 flex-col rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      >
        {error ? (
          <p role="alert" className="mb-2 shrink-0 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="mb-2 shrink-0 rounded-lg border border-emerald-900 bg-emerald-950/60 px-3 py-2 text-sm text-emerald-200">
            {notice}
          </p>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {!gate ? (
            <p className="text-sm text-slate-400">
              No check yet for this domain. Press <span className="text-slate-200">Check DNS</span> to
              read the public SPF, DKIM and DMARC records.
            </p>
          ) : (
            <ul className="space-y-2">
              {gate.checks.map((item) => {
                const pass = item.status === "pass";
                return (
                  <li
                    key={item.key}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-200">{item.label}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">{item.detail}</p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                        pass
                          ? "border-emerald-800 bg-emerald-950/60 text-emerald-200"
                          : "border-rose-800 bg-rose-950/60 text-rose-200"
                      }`}
                    >
                      {pass ? "Pass" : "Fail"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {gate && missing.length > 0 ? (
            <p className="mt-2 text-[11px] text-amber-300">
              Live send gate is blocked until these pass: {missing.join(", ")}.
            </p>
          ) : null}

          <h2 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Records to add at your DNS provider
          </h2>
          <div className="mt-2 overflow-x-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900 text-slate-400">
                <tr>
                  <th className="px-2 py-1.5 font-medium">Record</th>
                  <th className="px-2 py-1.5 font-medium">Name</th>
                  <th className="px-2 py-1.5 font-medium">Value</th>
                </tr>
              </thead>
              <tbody>
                {guide.map((item) => (
                  <tr key={item.key} className="border-t border-slate-800/70 align-top">
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <p className="text-slate-200">{item.label}</p>
                      <p className="text-[11px] text-slate-500">{item.type}</p>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-slate-300">{item.name}</td>
                    <td className="px-2 py-1.5">
                      <p className="break-all font-mono text-slate-200">{item.value}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">{item.note}</p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <p className="mt-2 shrink-0 text-[11px] text-slate-500">
          DNS is read from public records by the web server. No external API key is used. DNS changes can
          take time to spread.
        </p>
      </section>
    </div>
  );
}
