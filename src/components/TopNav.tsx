"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "New bill", icon: "🧾" },
  { href: "/history", label: "My bills", icon: "📋" },
  { href: "/trips", label: "Trip mode", icon: "🧳" },
];

/** Top navigation shared by all main pages. */
export default function TopNav() {
  const pathname = usePathname();

  return (
    <nav className="flex items-center gap-1.5" aria-label="Main navigation">
      {LINKS.map((link) => {
        const active =
          link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              active
                ? "bg-emerald-600 text-white shadow-sm"
                : "border border-slate-300 bg-white text-slate-700 hover:border-emerald-400 hover:text-emerald-700"
            }`}
          >
            <span aria-hidden>{link.icon}</span>
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
