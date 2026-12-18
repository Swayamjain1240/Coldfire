"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiRequest } from "@/lib/client-api";

const LABELS = [
  { id: "INTERESTED", text: "Interested", className: "border-emerald-800 bg-emerald-950/60 text-emerald-200" },
  { id: "NOT_NOW", text: "Not now", className: "border-sky-800 bg-sky-950/60 text-sky-200" },
  { id: "NO", text: "No", className: "border-rose-800 bg-rose-950/60 text-rose-200" },
  { id: "AUTO_REPLY", text: "Auto reply", className: "border-slate-700 bg-slate-800/70 text-slate-300" },
  { id: "UNCLEAR", text: "Needs review", className: "border-amber-800 bg-amber-950/60 text-amber-200" },
];
const LABEL_MAP = Object.fromEntries(LABELS.map((item) => [item.id, item]));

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

export default function RepliesView({ replies = [], pendingFollowUps = [], sentFollowUps = [] }) {
  const router = useRouter();
  const [tab, setTab] = useState("replies");
  const [filter, setFilter] = useState("ALL");
  const [labelEdits, setLabelEdits] = useState({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const shownReplies = replies.filter((reply) => filter === "ALL" || reply.label === filter);

  async function saveLabel(reply) {
    if (busy) return;
    const label = labelEdits[reply.id] ?? reply.label;
    setBusy(`reply:${reply.id}`);
    setError("");
    setNotice("");
    const result = await apiRequest(`/api/replies/${reply.id}`, {
      method: "PATCH",
      body: { label },
    });
    setBusy("");
    if (!result.ok) {
      setError(result.error?.message ?? "Could not save the label. Try again.");
      return;
    }
    setLabelEdits((prev) => {
      const next = { ...prev };
      delete next[reply.id];
      return next;
    });
    const parts = [`Reply saved as ${LABEL_MAP[label]?.text ?? label}.`];
    if (result.data.cancelledFollowUps > 0) parts.push("Pending follow-up stopped.");
    if (result.data.suppressed) parts.push("Address added to the opt-out list.");
    setNotice(parts.join(" "));
    router.refresh();
  }

  async function stopFollowUp(messageId) {
    if (busy) return;
    setBusy(`followup:${messageId}`);
    setError("");
    setNotice("");
    const result = await apiRequest(`/api/messages/${messageId}/follow-up`, {
      method: "PATCH",
      body: { stop: true },
    });
    setBusy("");
    if (!result.ok) {
      setError(result.error?.message ?? "Could not stop the follow-up. Try again.");
      return;
    }
    setNotice(
      result.data.cancelledFollowUps > 0
        ? "Follow-up stopped for this contact."
        : "Follow-ups are now off for this contact.",
    );
    router.refresh();
  }

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col">
      <header className="shrink-0">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Replies</h1>
        <p className="mt-0.5 text-xs text-slate-400">
          Replies found in your mailbox. Review the label and stop follow-ups for one person.
        </p>
      </header>

      <div role="tablist" aria-label="Reply sections" className="mt-3 flex shrink-0 gap-1 border-b border-slate-800">
        {[
          { id: "replies", label: `Replies (${replies.length})` },
          { id: "followups", label: `Follow-ups (${pendingFollowUps.length + sentFollowUps.length})` },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`panel-${item.id}`}
            onClick={() => setTab(item.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              tab === item.id
                ? "border-orange-500 text-white"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <section
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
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

        {tab === "replies" ? (
          <>
            <div className="flex shrink-0 flex-wrap gap-1.5">
              {[{ id: "ALL", text: "All" }, ...LABELS].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  aria-pressed={filter === item.id}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                    filter === item.id
                      ? "border-orange-500 bg-orange-500/15 text-orange-200"
                      : "border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                  }`}
                >
                  {item.text}
                </button>
              ))}
            </div>

            {shownReplies.length === 0 ? (
              <p className="mt-4 text-sm text-slate-400">
                {replies.length === 0
                  ? "No replies yet. Set IMAP_HOST, IMAP_PORT, IMAP_USER and IMAP_PASSWORD in .env and start the worker. The worker checks your mailbox every 3 minutes."
                  : "No replies with this label."}
              </p>
            ) : (
              <div className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
                {shownReplies.map((reply) => {
                  const labelInfo = LABEL_MAP[reply.label] ?? LABEL_MAP.UNCLEAR;
                  const chosen = labelEdits[reply.id] ?? reply.label;
                  return (
                    <article key={reply.id} className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-xs text-slate-200">{reply.fromEmail}</p>
                          <p className="truncate text-[11px] text-slate-400">
                            {[reply.contactName, reply.campaignName, formatDate(reply.receivedAt)]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {reply.isOptOut ? (
                            <span className="rounded-full border border-rose-800 bg-rose-950/60 px-2 py-0.5 text-[11px] font-medium text-rose-200">
                              Opt-out
                            </span>
                          ) : null}
                          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${labelInfo.className}`}>
                            {labelInfo.text}
                          </span>
                        </div>
                      </div>

                      <p className="mt-2 truncate text-xs font-medium text-slate-200">
                        {reply.subject || "(no subject)"}
                      </p>
                      <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-slate-400">
                        {reply.text}
                      </p>

                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <label className="text-[11px] uppercase tracking-wide text-slate-400">
                          Label
                          <select
                            value={chosen}
                            disabled={busy !== ""}
                            onChange={(event) =>
                              setLabelEdits((prev) => ({ ...prev, [reply.id]: event.target.value }))
                            }
                            className="ml-1.5 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs normal-case text-slate-100 outline-none focus:ring-2 focus:ring-orange-500/60"
                          >
                            {LABELS.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.text}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          onClick={() => saveLabel(reply)}
                          disabled={busy !== "" || chosen === reply.label}
                          className="rounded-md bg-orange-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {busy === `reply:${reply.id}` ? "Saving..." : "Save label"}
                        </button>
                        <span className="text-[11px] text-slate-500">Mail status: {reply.messageStatus}</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            <p className="mt-2 shrink-0 text-[11px] text-slate-500">
              Latest 30 replies shown. A human label stops pending follow-ups. Auto replies do not stop them.
            </p>
          </>
        ) : (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Pending follow-ups ({pendingFollowUps.length})
              </h2>
              {pendingFollowUps.length === 0 ? (
                <p className="mt-2 text-sm text-slate-400">No follow-ups are waiting.</p>
              ) : (
                <div className="mt-2 space-y-2">
                  {pendingFollowUps.map((item) => (
                    <article key={item.id} className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-xs text-slate-200">{item.contactEmail}</p>
                          <p className="truncate text-[11px] text-slate-400">
                            {[item.contactName, item.campaignName].filter(Boolean).join(" · ")}
                          </p>
                          <p className="mt-1 truncate text-xs text-slate-300">{item.subject}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-[11px] text-slate-400">Due {formatDate(item.followUpDueAt)}</p>
                          <p className="text-[11px] text-slate-500">{item.status}</p>
                        </div>
                      </div>
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() => stopFollowUp(item.id)}
                          disabled={busy !== ""}
                          className="rounded-md border border-rose-700 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {busy === `followup:${item.id}` ? "Stopping..." : "Stop follow-up"}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Sent follow-ups ({sentFollowUps.length})
              </h2>
              {sentFollowUps.length === 0 ? (
                <p className="mt-2 text-sm text-slate-400">
                  No follow-ups sent. The worker checks a sent mail 4 days later and sends one short follow-up only if there is no reply.
                </p>
              ) : (
                <div className="mt-2 overflow-x-auto rounded-lg border border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-900 text-slate-400">
                      <tr>
                        <th className="px-2 py-1.5 font-medium">Status</th>
                        <th className="px-2 py-1.5 font-medium">Contact</th>
                        <th className="hidden px-2 py-1.5 font-medium sm:table-cell">Subject</th>
                        <th className="hidden px-2 py-1.5 font-medium sm:table-cell">Campaign</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sentFollowUps.map((item) => (
                        <tr key={item.id} className="border-t border-slate-800/70">
                          <td className="whitespace-nowrap px-2 py-1.5 text-slate-200">{item.status}</td>
                          <td className="max-w-0 truncate px-2 py-1.5 font-mono text-slate-300">{item.contactEmail}</td>
                          <td className="hidden max-w-0 truncate px-2 py-1.5 text-slate-300 sm:table-cell">{item.subject}</td>
                          <td className="hidden max-w-0 truncate px-2 py-1.5 text-slate-400 sm:table-cell">{item.campaignName}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Maximum two mails per contact: one first mail and one follow-up.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
