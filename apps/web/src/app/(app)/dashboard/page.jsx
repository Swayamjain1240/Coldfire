import Link from "next/link";
import { prisma } from "@coldfire/db";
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
    phase: "Later",
    title: "AI draft and safe send",
    text: "Test mode first. Real domain after warm-up.",
  },
];

export default async function DashboardPage() {
  const user = await requireUser();

  const [campaigns, mails, replied, bounced] = await Promise.all([
    prisma.campaign.count({ where: { userId: user.id } }),
    prisma.message.count({ where: { userId: user.id } }),
    prisma.message.count({ where: { userId: user.id, status: "REPLIED" } }),
    prisma.message.count({ where: { userId: user.id, status: "BOUNCED" } }),
  ]);

  const stats = [
    { label: "Campaigns", value: campaigns },
    { label: "Mails", value: mails },
    { label: "Replied", value: replied },
    { label: "Bounced", value: bounced },
  ];

  const joined = new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(
    new Date(user.createdAt),
  );
  const firstName = user.name.split(" ")[0] || user.name;

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            Welcome, {firstName}
          </h1>
          <p className="text-sm text-slate-400">Your account is ready. No mail is sent yet.</p>
        </div>
        <span className="rounded-full border border-emerald-800 bg-emerald-950/60 px-3 py-1 text-xs font-medium text-emerald-300">
          Account secured
        </span>
      </header>

      <section aria-label="Totals" className="grid grid-cols-4 gap-2 sm:gap-3">
        {stats.map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-slate-800 bg-slate-900/60 px-2 py-3 text-center sm:px-4 sm:text-left"
          >
            <p className="text-[11px] uppercase tracking-wide text-slate-400 sm:text-xs">
              {item.label}
            </p>
            <p className="mt-1 text-xl font-semibold sm:text-2xl">{item.value}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-sm font-semibold text-slate-200">Account</h2>
          <dl className="mt-3 space-y-1.5 text-sm">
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
          <ul className="mt-3 space-y-2.5">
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
