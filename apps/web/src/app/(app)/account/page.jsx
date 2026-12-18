import Link from "next/link";
import { prisma } from "@coldfire/db";
import AccountDangerZone from "@/components/account/AccountDangerZone";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Account - Coldfire" };

// Account screen: data summary and the delete account confirm step.
export default async function AccountPage() {
  const user = await requireUser();
  const [campaigns, contacts, messages, replies] = await Promise.all([
    prisma.campaign.count({ where: { userId: user.id } }),
    prisma.contact.count({ where: { campaign: { userId: user.id } } }),
    prisma.message.count({ where: { userId: user.id } }),
    prisma.reply.count({ where: { userId: user.id } }),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
      <header className="shrink-0">
        <Link href="/dashboard" className="text-xs font-medium text-orange-400 hover:text-orange-300">
          &larr; Dashboard
        </Link>
        <h1 className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">Account</h1>
        <p className="mt-0.5 text-xs text-slate-400">
          Signed in as <span className="break-all font-mono text-slate-200">{user.email}</span>
        </p>
      </header>

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Account data">
        {[
          { label: "Campaigns", value: campaigns },
          { label: "Contacts", value: contacts },
          { label: "Messages", value: messages },
          { label: "Replies", value: replies },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-center sm:text-left"
          >
            <p className="text-[11px] uppercase tracking-wide text-slate-400">{item.label}</p>
            <p className="mt-0.5 text-lg font-semibold">{item.value}</p>
          </div>
        ))}
      </section>

      <AccountDangerZone email={user.email} />
    </div>
  );
}
