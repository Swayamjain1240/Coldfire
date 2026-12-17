"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiRequest } from "@/lib/client-api";

const TABS = [
  { id: "import", label: "Import" },
  { id: "contacts", label: "Contacts" },
  { id: "limits", label: "Limits" },
];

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

export default function CampaignWorkspace({ campaign, recentMessages = [], testMode = true }) {
  const router = useRouter();
  const [tab, setTab] = useState("import");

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
              <dd className="font-medium">{campaign.warmup ? "On (10/day)" : "Off"}</dd>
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
