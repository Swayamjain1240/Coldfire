"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiRequest } from "@/lib/client-api";

export default function AccountDangerZone({ email }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ready = confirm.trim() === "DELETE" && password.length > 0 && !busy;

  async function handleDelete(event) {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError("");
    const result = await apiRequest("/api/account", {
      method: "DELETE",
      body: { confirm: confirm.trim(), password },
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error?.message ?? "Could not delete the account. Try again.");
      return;
    }
    setBusy(false);
    router.replace("/");
    router.refresh();
  }

  return (
    <section
      aria-label="Danger zone"
      className="flex min-h-0 flex-1 flex-col rounded-xl border border-rose-900/70 bg-slate-900/60 p-4"
    >
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        <h2 className="text-sm font-semibold text-rose-200">Delete account</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          This cannot be undone. Deletion removes your profile, resume file, campaigns, contacts,
          messages, replies, suppressions, domain checks, mailboxes and sessions. All addresses from
          your data, and this account email ({email}), are added to the do-not-contact list so no
          Coldfire campaign mails them again. Test mode and safety rules do not change.
        </p>

        {error ? (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
          >
            {error}
          </p>
        ) : null}

        <form onSubmit={handleDelete} className="mt-3 space-y-2">
          <label className="block text-[11px] uppercase tracking-wide text-slate-400">
            Current password
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-orange-500/60"
            />
          </label>
          <label className="block text-[11px] uppercase tracking-wide text-slate-400">
            Type DELETE to confirm
            <input
              type="text"
              name="confirm"
              autoComplete="off"
              spellCheck={false}
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              disabled={busy}
              placeholder="DELETE"
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-sm text-slate-100 outline-none placeholder:text-slate-600 focus:ring-2 focus:ring-orange-500/60"
            />
          </label>
          <button
            type="submit"
            disabled={!ready}
            className="rounded-lg border border-rose-700 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Deleting..." : "Delete account permanently"}
          </button>
        </form>
      </div>
    </section>
  );
}
