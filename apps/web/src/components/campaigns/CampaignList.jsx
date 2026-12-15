"use client";

import Link from "next/link";
import { useState } from "react";
import { apiRequest } from "@/lib/client-api";

const PAGE_SIZE = 6;

function formatDate(value) {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date(value));
}

export default function CampaignList({ initialItems, initialNextCursor }) {
  const [pages, setPages] = useState([
    { cursor: null, items: initialItems, nextCursor: initialNextCursor },
  ]);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const page = pages[index];

  async function goNext() {
    if (busy || !page.nextCursor) return;
    setBusy(true);
    setError("");
    const result = await apiRequest(
      `/api/campaigns?limit=${PAGE_SIZE}&cursor=${encodeURIComponent(page.nextCursor)}`,
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.error?.message ?? "Could not load campaigns. Try again.");
      return;
    }
    setPages((list) => [
      ...list,
      { cursor: page.nextCursor, items: result.data.items, nextCursor: result.data.nextCursor },
    ]);
    setIndex((i) => i + 1);
  }

  function goBack() {
    if (busy || index === 0) return;
    setError("");
    setIndex((i) => i - 1);
  }

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Campaigns</h1>
          <p className="mt-1 text-sm text-slate-400">
            One campaign is one list of contacts and one set of safety limits.
          </p>
        </div>
        <Link
          href="/campaigns/new"
          className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-orange-400"
        >
          New campaign
        </Link>
      </header>

      {error ? (
        <p
          role="alert"
          className="mt-3 shrink-0 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
        >
          {error}
        </p>
      ) : null}

      {pages[0].items.length === 0 ? (
        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center">
          <p className="text-sm text-slate-300">No campaigns yet.</p>
          <p className="mt-1 text-xs text-slate-500">
            Create a campaign, then paste your email list.
          </p>
        </div>
      ) : (
        <ul className="mt-4 flex flex-col gap-2">
          {page.items.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{item.name}</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  {item.contactCount} contacts · {item.dailyLimit}/day · {item.warmup ? "warm-up on" : "warm-up off"} ·{" "}
                  {formatDate(item.createdAt)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-slate-300">
                  {item.status}
                </span>
                <Link
                  href={`/campaigns/${item.id}`}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 hover:text-white"
                >
                  Open
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-auto flex shrink-0 items-center justify-between pt-4 text-xs text-slate-400">
        <button
          type="button"
          onClick={goBack}
          disabled={busy || index === 0}
          className="rounded-lg border border-slate-700 px-3 py-1.5 font-medium text-slate-200 hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Back
        </button>
        <span>
          Page {index + 1} · {page.items.length} shown
        </span>
        <button
          type="button"
          onClick={goNext}
          disabled={busy || !page.nextCursor}
          className="rounded-lg border border-slate-700 px-3 py-1.5 font-medium text-slate-200 hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? "Loading..." : "Next"}
        </button>
      </div>
    </div>
  );
}
