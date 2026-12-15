import Link from "next/link";

export default function AuthCard({ title, subtitle, children, footer }) {
  return (
    <main className="flex h-dvh items-center justify-center bg-slate-950 px-4 text-slate-100">
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl">
        <Link
          href="/"
          className="text-xs font-semibold uppercase tracking-[0.2em] text-orange-400"
        >
          Coldfire
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-slate-400">{subtitle}</p> : null}
        <div className="mt-5">{children}</div>
        {footer ? (
          <p className="mt-5 text-center text-sm text-slate-400">{footer}</p>
        ) : null}
      </div>
    </main>
  );
}
