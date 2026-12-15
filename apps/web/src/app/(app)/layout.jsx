import Link from "next/link";
import SignOutButton from "@/components/app/SignOutButton";
import { requireUser } from "@/lib/session";

// Authenticated app shell. Fixed to one viewport (no page-level scrolling).
export default async function AppLayout({ children }) {
  const user = await requireUser();

  return (
    <div className="flex h-dvh overflow-hidden bg-slate-950 text-slate-100">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-slate-800 bg-slate-900/60 p-4 md:flex">
        <Link
          href="/dashboard"
          className="text-xs font-semibold uppercase tracking-[0.2em] text-orange-400"
        >
          Coldfire
        </Link>
        <nav aria-label="Main" className="mt-6 flex flex-col gap-1">
          <Link
            href="/dashboard"
            aria-current="page"
            className="rounded-lg bg-slate-800 px-3 py-2 text-sm font-medium text-white"
          >
            Dashboard
          </Link>
        </nav>
        <div className="mt-auto border-t border-slate-800 pt-3">
          <p className="truncate text-sm font-medium">{user.name}</p>
          <p className="truncate text-xs text-slate-400">{user.email}</p>
          <div className="mt-3">
            <SignOutButton />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3 md:hidden">
          <Link
            href="/dashboard"
            className="text-xs font-semibold uppercase tracking-[0.2em] text-orange-400"
          >
            Coldfire
          </Link>
          <div className="w-24">
            <SignOutButton />
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto p-4 md:p-8">{children}</main>
      </div>
    </div>
  );
}
