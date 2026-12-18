"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/profile", label: "Profile" },
  { href: "/campaigns", label: "Campaigns" },
  { href: "/replies", label: "Replies" },
  { href: "/domain", label: "Domain" },
  { href: "/account", label: "Account" },
];

export default function NavLinks({ variant = "sidebar" }) {
  const pathname = usePathname();
  const isActive = (href) => pathname === href || pathname.startsWith(`${href}/`);

  if (variant === "mobile") {
    return (
      <nav aria-label="Main" className="flex flex-wrap items-center gap-1">
        {LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            aria-current={isActive(link.href) ? "page" : undefined}
            className={`rounded-md px-2 py-1 text-xs font-medium ${
              isActive(link.href) ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            {link.label}
          </Link>
        ))}
      </nav>
    );
  }

  return (
    <nav aria-label="Main" className="mt-6 flex flex-col gap-1">
      {LINKS.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          aria-current={isActive(link.href) ? "page" : undefined}
          className={`rounded-lg px-3 py-2 text-sm font-medium ${
            isActive(link.href) ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"
          }`}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
