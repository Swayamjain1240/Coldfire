import Link from "next/link";

export default function Home() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-slate-950 px-6 text-slate-100">
      <div className="w-full max-w-xl text-center">
        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-orange-400">
          Bulk personalized outreach
        </p>
        <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">Coldfire</h1>
        <p className="mt-5 text-base leading-7 text-slate-300 sm:text-lg">
          Paste 1000+ emails. Upload your resume. Get one personal mail per contact.
          Sent slowly, with safety limits, and tracked on one dashboard.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/signup"
            className="rounded-lg bg-orange-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-orange-400"
          >
            Create account
          </Link>
          <Link
            href="/signin"
            className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-medium text-slate-200 transition hover:border-slate-500"
          >
            Sign in
          </Link>
        </div>
        <p className="mt-6 text-xs text-slate-500">
          Accounts are live. Campaign screens arrive in the next phases.
        </p>
      </div>
    </main>
  );
}
