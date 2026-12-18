"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiRequest } from "@/lib/client-api";

const TABS = [
  { id: "import", label: "Import" },
  { id: "contacts", label: "Contacts" },
  { id: "preview", label: "Preview" },
  { id: "limits", label: "Limits" },
];

const DRAFT_PAGE = 12;
const DRAFT_BATCH = 25;
const DRAFT_STATUS = {
  DRAFT: { label: "Draft", className: "border-sky-800 bg-sky-950/60 text-sky-200" },
  NEEDS_REVIEW: { label: "Needs review", className: "border-amber-800 bg-amber-950/60 text-amber-200" },
  APPROVED: { label: "Approved", className: "border-emerald-800 bg-emerald-950/60 text-emerald-200" },
};
const CHECK_LABELS = {
  EMPTY: "Subject and body are required",
  SUBJECT: "Subject length is out of range",
  LENGTH: "Body length is out of range",
  CRLF: "Broken line break in subject or body",
  PLACEHOLDER: "Unfilled placeholder text",
  GREETING: "Greeting must use the contact first name",
  FOOTER: "Footer must have your name, address and opt-out line",
  NUMBER: "Number is not in your profile or contact data",
  BANNED_CLAIM: "Claim about salary, visa or a guarantee",
  LINK: "Too many links or a link shortener",
  USED_FACTS: "Fact is not from your profile or contact data",
  SIMILAR: "Too close to another mail in this campaign",
  AI_ERROR: "Writer failed. A template draft is saved for review",
};

const REASON_LABELS = [
  { key: "INVALID", label: "Bad email" },
  { key: "DUPLICATE", label: "Duplicate" },
  { key: "SUPPRESSED", label: "On opt-out list" },
  { key: "ROLE_ADDRESS", label: "General inbox" },
];

const CONTACTS_PAGE_SIZE = 10;
const SEND_BATCH = 100;

function csvCell(value) {
  let text = String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim();
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function countLines(text) {
  return text.split(/\r?\n/).filter((line) => line.trim()).length;
}

function issueText(code) {
  if (CHECK_LABELS[code]) return CHECK_LABELS[code];
  if (code.startsWith("AI_ERROR")) return CHECK_LABELS.AI_ERROR;
  return code;
}

export default function CampaignWorkspace({ campaign, recentMessages = [], drafts: initialDrafts = [], testMode = true }) {
  const router = useRouter();
  const [tab, setTab] = useState("import");

  // Preview / approve state. Local edits sit on top of the server drafts, so a
  // router.refresh() shows fresh worker results without a sync effect.
  const [draftEdits, setDraftEdits] = useState({});
  const drafts = initialDrafts.map((draft) => ({ ...draft, ...(draftEdits[draft.id] ?? {}) }));
  const [draftBusy, setDraftBusy] = useState("");
  const [draftError, setDraftError] = useState("");
  const [draftNotice, setDraftNotice] = useState("");

  function clearDraftEdit(id) {
    setDraftEdits((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  function refreshLater() {
    for (const ms of [1500, 3500, 6000]) {
      window.setTimeout(() => router.refresh(), ms);
    }
  }

  async function generateDrafts() {
    if (draftBusy) return;
    setDraftBusy("generate");
    setDraftError("");
    setDraftNotice("");
    const result = await apiRequest(`/api/campaigns/${campaign.id}/generate`, {
      method: "POST",
      body: { limit: DRAFT_BATCH },
    });
    setDraftBusy("");
    if (!result.ok) {
      setDraftError(result.error?.message ?? "Could not queue drafts. Try again.");
      return;
    }
    setDraftNotice(
      `Queued ${result.data.queued} drafts. The worker writes them in a few seconds. ${result.data.remaining} contacts left.`,
    );
    refreshLater();
  }

  async function approveAllDrafts() {
    if (draftBusy) return;
    setDraftBusy("approve-all");
    setDraftError("");
    setDraftNotice("");
    const result = await apiRequest(`/api/campaigns/${campaign.id}/approve-all`, {
      method: "POST",
      body: {},
    });
    setDraftBusy("");
    if (!result.ok) {
      setDraftError(result.error?.message ?? "Could not approve drafts. Try again.");
      return;
    }
    setDraftNotice(
      `Approved ${result.data.approved} drafts. Skipped ${result.data.skipped} that failed checks.`,
    );
    router.refresh();
  }

  function changeDraft(id, field, value) {
    setDraftEdits((prev) => ({ ...prev, [id]: { ...(prev[id] ?? {}), [field]: value } }));
  }

  async function saveDraft(draft) {
    const result = await apiRequest(`/api/messages/${draft.id}`, {
      method: "PATCH",
      body: { subject: draft.subject, body: draft.body },
    });
    if (!result.ok) {
      const detail = result.error?.fields
        ? Object.values(result.error.fields).join(" ")
        : "";
      setDraftError([result.error?.message ?? "Could not save the draft.", detail].filter(Boolean).join(" "));
      return false;
    }
    clearDraftEdit(draft.id);
    return true;
  }

  async function handleSaveDraft(draft) {
    if (draftBusy) return;
    setDraftBusy(`save:${draft.id}`);
    setDraftError("");
    setDraftNotice("");
    const ok = await saveDraft(draft);
    setDraftBusy("");
    if (ok) {
      setDraftNotice("Draft saved.");
      router.refresh();
    }
  }

  async function handleApproveDraft(draft) {
    if (draftBusy) return;
    setDraftBusy(`approve:${draft.id}`);
    setDraftError("");
    setDraftNotice("");
    // Save any edit first, then approve the saved text.
    const saved = await saveDraft(draft);
    if (!saved) {
      setDraftBusy("");
      return;
    }
    const result = await apiRequest(`/api/messages/${draft.id}/approve`, {
      method: "PATCH",
      body: {},
    });
    setDraftBusy("");
    if (!result.ok) {
      const detail = result.error?.fields
        ? Object.values(result.error.fields).join(" ")
        : "";
      setDraftError([result.error?.message ?? "Could not approve the draft.", detail].filter(Boolean).join(" "));
      return;
    }
    setDraftEdits((prev) => ({ ...prev, [draft.id]: { ...(prev[draft.id] ?? {}), status: "APPROVED", lastError: null } }));
    setDraftNotice("Draft approved. It sends first when you queue the campaign on the Limits tab.");
    router.refresh();
  }

  async function handleRegenerateDraft(draft) {
    if (draftBusy) return;
    setDraftBusy(`regen:${draft.id}`);
    setDraftError("");
    setDraftNotice("");
    const result = await apiRequest(`/api/messages/${draft.id}/regenerate`, {
      method: "POST",
      body: {},
    });
    setDraftBusy("");
    if (!result.ok) {
      setDraftError(result.error?.message ?? "Could not queue a new draft.");
      return;
    }
    clearDraftEdit(draft.id);
    setDraftNotice("Queued a new draft. The worker writes it in a few seconds.");
    refreshLater();
  }

  // Test send state
  const [testBusy, setTestBusy] = useState(false);
  const [testError, setTestError] = useState("");
  const [testNotice, setTestNotice] = useState("");

  // Batch send state (live or test mode, the worker applies the mode)
  const [sendBusy, setSendBusy] = useState(false);
  const [sendError, setSendError] = useState("");
  const [sendNotice, setSendNotice] = useState("");

  async function queueBatch() {
    if (sendBusy) return;
    if (!testMode) {
      const go = window.confirm(
        `Queue up to ${SEND_BATCH} real mails now? Daily limit, warm-up and gaps still apply.`,
      );
      if (!go) return;
    }
    setSendBusy(true);
    setSendError("");
    setSendNotice("");
    const result = await apiRequest(`/api/campaigns/${campaign.id}/send`, {
      method: "POST",
      body: { limit: SEND_BATCH },
    });
    setSendBusy(false);
    if (!result.ok) {
      setSendError(result.error?.message ?? "Could not queue the mails. Try again.");
      return;
    }
    const { queued, remaining, live } = result.data;
    setSendNotice(
      live
        ? `Queued ${queued} live mails. ${remaining} contacts left.`
        : `Queued ${queued} mails in test mode. Every mail goes to TEST_INBOX. ${remaining} contacts left.`,
    );
    router.refresh();
  }

  async function queueTestMail() {
    if (testBusy) return;
    setTestBusy(true);
    setTestError("");
    setTestNotice("");
    const result = await apiRequest(`/api/campaigns/${campaign.id}/test-send`, {
      method: "POST",
      body: { count: 1 },
    });
    setTestBusy(false);
    if (!result.ok) {
      setTestError(result.error?.message ?? "Could not queue the test mail. Try again.");
      return;
    }
    setTestNotice(`Queued ${result.data.queued} test mail. The worker sends it to your test inbox.`);
    router.refresh();
  }

  // Import state
  const [text, setText] = useState("");
  const [report, setReport] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [contactTotal, setContactTotal] = useState(campaign.contactCount);

  // Contacts state
  const [contacts, setContacts] = useState([]);
  const [contactsNext, setContactsNext] = useState(null);
  const [contactsPrev, setContactsPrev] = useState([]);
  const [contactsCursor, setContactsCursor] = useState(null);
  const [contactsLoaded, setContactsLoaded] = useState(false);
  const [contactsBusy, setContactsBusy] = useState(false);
  const [contactsError, setContactsError] = useState("");

  async function loadContacts(cursor) {
    setContactsBusy(true);
    setContactsError("");
    const query = `limit=${CONTACTS_PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const result = await apiRequest(`/api/campaigns/${campaign.id}/contacts?${query}`);
    setContactsBusy(false);
    if (!result.ok) {
      setContactsError(result.error?.message ?? "Could not load contacts. Try again.");
      return;
    }
    setContacts(result.data.items);
    setContactsNext(result.data.nextCursor);
    setContactsCursor(cursor);
    setContactsLoaded(true);
  }

  function openTab(nextTab) {
    setTab(nextTab);
    if (nextTab === "contacts" && !contactsLoaded && !contactsBusy) {
      loadContacts(null);
    }
  }

  async function contactsNextPage() {
    if (contactsBusy || !contactsNext) return;
    setContactsPrev((stack) => [...stack, contactsCursor]);
    await loadContacts(contactsNext);
  }

  async function contactsPrevPage() {
    if (contactsBusy || contactsPrev.length === 0) return;
    const stack = [...contactsPrev];
    const previous = stack.pop() ?? null;
    setContactsPrev(stack);
    await loadContacts(previous);
  }

  async function handleImport(event) {
    event.preventDefault();
    if (importing) return;
    setImporting(true);
    setImportError("");
    const result = await apiRequest(`/api/campaigns/${campaign.id}/import`, {
      method: "POST",
      body: { text },
    });
    setImporting(false);
    if (!result.ok) {
      setImportError(result.error?.message ?? "Could not import the list. Try again.");
      return;
    }
    setReport(result.data.report);
    setContactTotal(result.data.report.contactsTotal);
    router.refresh();
  }

  function resetImport() {
    setReport(null);
    setText("");
    setImportError("");
  }

  function downloadBadRows() {
    if (!report?.badRows?.length) return;
    const header = "line,reason,email,raw";
    const rows = report.badRows.map((row) =>
      [row.line, row.reason, row.email ?? "", row.raw ?? ""].map(csvCell).join(","),
    );
    const blob = new Blob([[header, ...rows].join("\n") + "\n"], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `coldfire-removed-${campaign.id}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const lines = countLines(text);

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col">
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href="/campaigns" className="text-xs font-medium text-orange-400 hover:text-orange-300">
            &larr; Campaigns
          </Link>
          <h1 className="mt-1 truncate text-xl font-semibold tracking-tight sm:text-2xl">
            {campaign.name}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {contactTotal} contacts · {campaign.status}
          </p>
        </div>
      </header>

      <div role="tablist" aria-label="Campaign sections" className="mt-3 flex shrink-0 gap-1 border-b border-slate-800">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`panel-${item.id}`}
            onClick={() => openTab(item.id)}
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

      {tab === "import" ? (
        <section
          role="tabpanel"
          id="panel-import"
          aria-labelledby="tab-import"
          className="mt-3 flex min-h-0 flex-1 flex-col rounded-xl border border-slate-800 bg-slate-900/60 p-4"
        >
          {importError ? (
            <p
              role="alert"
              className="mb-3 shrink-0 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
            >
              {importError}
            </p>
          ) : null}

          {!report ? (
            <form onSubmit={handleImport} className="flex min-h-0 flex-1 flex-col">
              <p className="shrink-0 text-xs text-slate-400">
                One contact per line. Use <span className="text-slate-200">email</span>,{" "}
                <span className="text-slate-200">email, name, company</span> or{" "}
                <span className="text-slate-200">Name &lt;email&gt;</span>. Max 5000 rows per paste.
              </p>
              <textarea
                id="importText"
                name="importText"
                aria-label="Paste emails"
                value={text}
                onChange={(event) => setText(event.target.value)}
                spellCheck={false}
                placeholder={"asha@acme.com, Asha Rao, Acme\nrahul@beta.io\nMeera <meera@gamma.org>"}
                className="mt-2 min-h-0 flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none placeholder:text-slate-600 focus:ring-2 focus:ring-orange-500/60"
              />
              <div className="mt-3 flex shrink-0 items-center justify-between gap-3">
                <span className="text-xs text-slate-400">{lines} rows pasted</span>
                <button
                  type="submit"
                  disabled={importing || lines === 0}
                  className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {importing ? "Cleaning..." : "Clean and import"}
                </button>
              </div>
            </form>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-5">
                <div className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2">
                  <p className="text-[11px] uppercase tracking-wide text-slate-400">Rows</p>
                  <p className="text-lg font-semibold">{report.total}</p>
                </div>
                <div className="rounded-lg border border-emerald-900 bg-emerald-950/40 px-3 py-2">
                  <p className="text-[11px] uppercase tracking-wide text-emerald-300">Added</p>
                  <p className="text-lg font-semibold text-emerald-200">{report.accepted}</p>
                </div>
                {REASON_LABELS.map((reason) => (
                  <div key={reason.key} className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2">
                    <p className="truncate text-[11px] uppercase tracking-wide text-slate-400">
                      {reason.label}
                    </p>
                    <p className="text-lg font-semibold">{report.byReason[reason.key] ?? 0}</p>
                  </div>
                ))}
              </div>

              <h2 className="mt-3 shrink-0 text-xs font-semibold uppercase tracking-wide text-slate-400">
                Removed rows ({report.removed})
              </h2>
              {report.badRows.length === 0 ? (
                <p className="mt-2 text-sm text-slate-400">No rows were removed. The whole list is clean.</p>
              ) : (
                <div className="mt-1 min-h-0 flex-1 overflow-y-auto rounded-lg border border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-900 text-slate-400">
                      <tr>
                        <th className="px-2 py-1.5 font-medium">Line</th>
                        <th className="px-2 py-1.5 font-medium">Reason</th>
                        <th className="px-2 py-1.5 font-medium">Row</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.badRows.map((row) => (
                        <tr key={`${row.line}-${row.reason}`} className="border-t border-slate-800/70">
                          <td className="px-2 py-1.5 text-slate-400">{row.line}</td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-slate-300">
                            {REASON_LABELS.find((r) => r.key === row.reason)?.label ?? row.reason}
                          </td>
                          <td className="max-w-0 truncate px-2 py-1.5 font-mono text-slate-200" title={row.raw}>
                            {row.raw}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {report.badRowsTruncated ? (
                <p className="mt-1 shrink-0 text-[11px] text-slate-500">
                  Showing the first {report.badRows.length} removed rows. The CSV has these rows.
                </p>
              ) : null}

              <div className="mt-3 flex shrink-0 flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={downloadBadRows}
                  disabled={report.badRows.length === 0}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-40"
                >
                  Download removed rows (CSV)
                </button>
                <button
                  type="button"
                  onClick={resetImport}
                  className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-orange-400"
                >
                  Import more
                </button>
              </div>
            </div>
          )}
        </section>
      ) : null}

      {tab === "contacts" ? (
        <section
          role="tabpanel"
          id="panel-contacts"
          aria-labelledby="tab-contacts"
          className="mt-3 flex min-h-0 flex-1 flex-col rounded-xl border border-slate-800 bg-slate-900/60 p-4"
        >
          {contactsError ? (
            <p
              role="alert"
              className="mb-3 shrink-0 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
            >
              {contactsError}
            </p>
          ) : null}
          {contactsBusy && !contactsLoaded ? (
            <p className="text-sm text-slate-400">Loading contacts...</p>
          ) : contactsLoaded && contacts.length === 0 ? (
            <p className="text-sm text-slate-400">No contacts yet. Paste a list in the Import tab.</p>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-2 py-2 font-medium">Email</th>
                    <th className="hidden px-2 py-2 font-medium sm:table-cell">Name</th>
                    <th className="hidden px-2 py-2 font-medium sm:table-cell">Company</th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((contact) => (
                    <tr key={contact.id} className="border-t border-slate-800/70">
                      <td className="max-w-0 truncate px-2 py-2 font-mono text-slate-100">{contact.email}</td>
                      <td className="max-w-0 truncate px-2 py-2 text-slate-300 sm:table-cell">
                        {contact.name ?? "—"}
                      </td>
                      <td className="max-w-0 truncate px-2 py-2 text-slate-400 sm:table-cell">
                        {contact.company ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-3 flex shrink-0 items-center justify-between text-xs text-slate-400">
            <button
              type="button"
              onClick={contactsPrevPage}
              disabled={contactsBusy || contactsPrev.length === 0}
              className="rounded-lg border border-slate-700 px-3 py-1.5 font-medium text-slate-200 hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Back
            </button>
            <span>{contactTotal} contacts in total</span>
            <button
              type="button"
              onClick={contactsNextPage}
              disabled={contactsBusy || !contactsNext}
              className="rounded-lg border border-slate-700 px-3 py-1.5 font-medium text-slate-200 hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {contactsBusy ? "Loading..." : "Next"}
            </button>
          </div>
        </section>
      ) : null}

      {tab === "preview" ? (
        <section
          role="tabpanel"
          id="panel-preview"
          aria-labelledby="tab-preview"
          className="mt-3 flex min-h-0 flex-1 flex-col rounded-xl border border-slate-800 bg-slate-900/60 p-4"
        >
          {draftError ? (
            <p
              role="alert"
              className="mb-2 shrink-0 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
            >
              {draftError}
            </p>
          ) : null}
          {draftNotice ? (
            <p
              role="status"
              className="mb-2 shrink-0 rounded-lg border border-emerald-900 bg-emerald-950/60 px-3 py-2 text-sm text-emerald-200"
            >
              {draftNotice}
            </p>
          ) : null}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-400">
              Write personal drafts, check them, edit and approve. Approved drafts send first from the
              Limits tab. Mail that fails checks stays in review until you fix it.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={generateDrafts}
                disabled={draftBusy !== ""}
                className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {draftBusy === "generate" ? "Queueing..." : `Write next ${DRAFT_BATCH} drafts`}
              </button>
              <button
                type="button"
                onClick={approveAllDrafts}
                disabled={draftBusy !== "" || drafts.length === 0}
                className="rounded-lg border border-emerald-600 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {draftBusy === "approve-all" ? "Approving..." : "Approve all that pass"}
              </button>
            </div>
          </div>

          {drafts.length === 0 ? (
            <p className="mt-4 text-sm text-slate-400">
              No drafts yet. Press &quot;Write next drafts&quot; to queue one mail per contact. The
              worker writes them with your profile and the contact data.
            </p>
          ) : (
            <div className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
              {drafts.map((draft) => {
                const status = DRAFT_STATUS[draft.status] ?? DRAFT_STATUS.DRAFT;
                const locked = draft.status === "APPROVED";
                const codes = draft.lastError
                  ? draft.lastError.split(",").filter(Boolean)
                  : [];
                return (
                  <article
                    key={draft.id}
                    className="rounded-lg border border-slate-800 bg-slate-950 p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs text-slate-200">{draft.contactEmail}</p>
                        <p className="truncate text-[11px] text-slate-400">
                          {[draft.contactName, draft.contactCompany].filter(Boolean).join(" · ") || "No name"}
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${status.className}`}
                      >
                        {status.label}
                      </span>
                    </div>

                    {codes.length > 0 ? (
                      <ul className="mt-2 space-y-0.5 rounded-md border border-amber-900 bg-amber-950/40 px-2 py-1.5 text-[11px] text-amber-200">
                        {codes.map((code, index) => (
                          <li key={`${code}-${index}`}>{issueText(code)}</li>
                        ))}
                      </ul>
                    ) : null}

                    <label className="mt-2 block text-[11px] uppercase tracking-wide text-slate-400">
                      Subject
                      <input
                        type="text"
                        value={draft.subject}
                        maxLength={120}
                        disabled={locked}
                        onChange={(event) => changeDraft(draft.id, "subject", event.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 outline-none disabled:opacity-70 focus:ring-2 focus:ring-orange-500/60"
                      />
                    </label>
                    <label className="mt-2 block text-[11px] uppercase tracking-wide text-slate-400">
                      Body
                      <textarea
                        value={draft.body}
                        rows={6}
                        maxLength={5000}
                        disabled={locked}
                        onChange={(event) => changeDraft(draft.id, "body", event.target.value)}
                        className="mt-1 w-full resize-y rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-xs leading-relaxed text-slate-100 outline-none disabled:opacity-70 focus:ring-2 focus:ring-orange-500/60"
                      />
                    </label>

                    {!locked ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveDraft(draft)}
                          disabled={draftBusy !== ""}
                          className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {draftBusy === `save:${draft.id}` ? "Saving..." : "Save"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApproveDraft(draft)}
                          disabled={draftBusy !== ""}
                          className="rounded-md bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {draftBusy === `approve:${draft.id}` ? "Approving..." : "Approve"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRegenerateDraft(draft)}
                          disabled={draftBusy !== ""}
                          className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {draftBusy === `regen:${draft.id}` ? "Queueing..." : "Regenerate"}
                        </button>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
          <p className="mt-2 shrink-0 text-[11px] text-slate-500">
            Latest {DRAFT_PAGE} drafts shown. Approved mail cannot be edited.
          </p>
        </section>
      ) : null}

      {tab === "limits" ? (
        <section
          role="tabpanel"
          id="panel-limits"
          aria-labelledby="tab-limits"
          className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/60 p-4"
        >
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2">
              <dt className="text-slate-400">Daily limit</dt>
              <dd className="font-medium">{campaign.dailyLimit} mails</dd>
            </div>
            <div className="flex justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2">
              <dt className="text-slate-400">Warm-up</dt>
              <dd className="font-medium">
                {campaign.warmup
                  ? campaign.warmupStarted
                    ? `On · day ${campaign.warmupDay}, up to ${campaign.warmupCap}/day`
                    : "On · starts at 10/day, then +10/day"
                  : "Off"}
              </dd>
            </div>
            <div className="flex justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2">
              <dt className="text-slate-400">Gap between mails</dt>
              <dd className="font-medium">
                {campaign.gapMinSeconds}–{campaign.gapMaxSeconds} s
              </dd>
            </div>
            <div className="flex justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2">
              <dt className="text-slate-400">Same domain gap</dt>
              <dd className="font-medium">{campaign.perDomainGapSeconds} s</dd>
            </div>
          </dl>
          <div className="mt-3 rounded-lg border border-orange-900 bg-orange-950/40 px-3 py-2 text-xs text-orange-200">
            {testMode
              ? "Test mode is on. Every mail goes to TEST_INBOX, never to the contact."
              : "Live sending is on. Mail goes to each contact. Limits, gaps and suppression still apply."}
          </div>
          {testError ? (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
            >
              {testError}
            </p>
          ) : null}
          {testNotice ? (
            <p
              role="status"
              className="mt-3 rounded-lg border border-emerald-900 bg-emerald-950/60 px-3 py-2 text-sm text-emerald-200"
            >
              {testNotice}
            </p>
          ) : null}
          {sendError ? (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
            >
              {sendError}
            </p>
          ) : null}
          {sendNotice ? (
            <p
              role="status"
              className="mt-3 rounded-lg border border-emerald-900 bg-emerald-950/60 px-3 py-2 text-sm text-emerald-200"
            >
              {sendNotice}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-400">
              Queue one test mail for the next contact without a message. Gaps and limits still apply.
            </p>
            <button
              type="button"
              onClick={queueTestMail}
              disabled={testBusy || !testMode}
              className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {testBusy ? "Queueing..." : "Queue test mail"}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2">
            <p className="text-xs text-slate-400">
              Queue up to {SEND_BATCH} contacts without a message. Limits, gaps and suppression still apply.
            </p>
            <button
              type="button"
              onClick={queueBatch}
              disabled={sendBusy}
              className="rounded-lg border border-orange-500 px-3 py-2 text-xs font-semibold text-orange-300 hover:bg-orange-500/10 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sendBusy ? "Queueing..." : testMode ? `Queue next ${SEND_BATCH} (test)` : `Send next ${SEND_BATCH} (live)`}
            </button>
          </div>

          <h2 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Latest messages
          </h2>
          {recentMessages.length === 0 ? (
            <p className="mt-2 text-sm text-slate-400">
              No messages yet. Queue a test mail to see the worker run.
            </p>
          ) : (
            <div className="mt-1 overflow-x-auto rounded-lg border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-2 py-1.5 font-medium">Status</th>
                    <th className="px-2 py-1.5 font-medium">Contact</th>
                    <th className="hidden px-2 py-1.5 font-medium sm:table-cell">Subject</th>
                    <th className="px-2 py-1.5 font-medium">Last error</th>
                  </tr>
                </thead>
                <tbody>
                  {recentMessages.map((message) => (
                    <tr key={message.id} className="border-t border-slate-800/70">
                      <td className="whitespace-nowrap px-2 py-1.5 text-slate-200">{message.status}</td>
                      <td className="max-w-0 truncate px-2 py-1.5 font-mono text-slate-300">
                        {message.contactEmail}
                      </td>
                      <td className="hidden max-w-0 truncate px-2 py-1.5 text-slate-300 sm:table-cell">
                        {message.subject}
                      </td>
                      <td className="max-w-0 truncate px-2 py-1.5 text-slate-400">
                        {message.lastError ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
