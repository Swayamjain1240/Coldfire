import Link from "next/link";
import { prisma } from "@coldfire/db";
import { computeSendStats, statusCountsFromGroups } from "@coldfire/core";
import { getEnv } from "@/lib/env";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Dashboard - Coldfire" };

const NEXT_STEPS = [
  {
    phase: "Step 1",
    title: "Sender profile",
    href: "/profile",
    text: "Add your name, intro, resume and legal footer.",
  },
  {
    phase: "Step 2",
    title: "Campaign and clean report",
    href: "/campaigns",
    text: "Paste 1000+ emails and get a clean list.",
  },
  {
    phase: "Step 3",
    title: "Queue and send mail",
    href: "/campaigns",
    text: "Queue a batch. Track sent, delivery, opens, replies and bounces.",
  },
];

export default async function DashboardPage() {
  const user = await requireUser();
  const { mailTestMode } = getEnv();

  const [campaigns, groups, complained] = await Promise.all([
    prisma.campaign.count({ where: { userId: user.id } }),
    prisma.message.groupBy({
      by: ["status"],
      where: { userId: user.id },
      _count: { _all: true },
    }),
    prisma.event.count({ where: { type: "COMPLAINED", message: { userId: user.id } } }),
  ]);

  const send = computeSendStats(statusCountsFromGroups(groups), complained);
  const stats = [
    { label: "Campaigns", value: campaigns },
    { label: "Sent", value: send.sent },
    { label: "Delivered", value: send.delivered },
    { label: "Opened", value: send.opened },
    { label: "Replied", value: send.replied },
    { label: "Bounced", value: send.bounced },
    { label: "Queued", value: send.queued },
    { label: "Failed", value: send.failed },
  ];

  const pct = (n) => `${(n * 100).toFixed(1)}%`;
  const joined = new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(
    new Date(user.createdAt),
  );
  const firstName = user.name.split(" ")[0] || user.name;

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            Welcome, {firstName}
          </h1>
          <p className="text-sm text-slate-400">
            {mailTestMode
              ? "Test mode is on. Every mail goes to your test inbox only."
              : "Live sending is on. Mail goes to each contact with safety limits."}
          </p>
        </div>
        <span
          className={`rounded-full border px-3 py-1 text-xs font-medium ${
            mailTestMode
              ? "border-orange-800 bg-orange-950/60 text-orange-300"
              : "border-emerald-800 bg-emerald-950/60 text-emerald-300"
          }`}
        >
          {mailTestMode ? "Test mode" : "Live sending"}
        </span>
      </header>

      <section aria-label="Send stats" className="grid grid-cols-4 gap-2">
        {stats.map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-slate-800 bg-slate-900/60 px-2 py-2 text-center sm:px-3 sm:text-left"
          >
            <p className="text-[11px] uppercase tracking-wide text-slate-400 sm:text-xs">
              {item.label}
            </p>
            <p className="mt-0.5 text-lg font-semibold sm:text-2xl">{item.value}</p>
          </div>
        ))}
      </section>
      <p className="text-xs text-slate-400">
        Open rate {pct(send.openRate)} · Bounce rate {pct(send.bounceRate)} (pauses over 2%) ·
        Complaint rate {pct(send.complaintRate)} (pauses over 0.1%) · Complaints {send.complained}
      </p>

      <section className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-sm font-semibold text-slate-200">Account</h2>
          <dl className="mt-2.5 space-y-1.5 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-slate-400">Name</dt>
              <dd className="truncate font-medium">{user.name}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-400">Email</dt>
              <dd className="truncate font-medium">{user.email}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-400">Role</dt>
              <dd className="font-medium">{user.role === "ADMIN" ? "Admin" : "Member"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-400">Joined</dt>
              <dd className="font-medium">{joined}</dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-sm font-semibold text-slate-200">What comes next</h2>
          <ul className="mt-2.5 space-y-2">
            {NEXT_STEPS.map((step) => (
              <li key={step.title} className="flex gap-3">
                <span className="mt-0.5 w-12 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-orange-400">
                  {step.phase}
                </span>
                <div className="min-w-0">
                  {step.href ? (
                    <Link
                      href={step.href}
                      className="text-sm font-medium text-slate-100 hover:text-orange-300"
                    >
                      {step.title}
                    </Link>
                  ) : (
                    <p className="text-sm font-medium">{step.title}</p>
                  )}
                  <p className="text-xs text-slate-400">{step.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
