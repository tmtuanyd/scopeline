"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type NavLink = { label: string; href: string; match: "exact" | "prefix"; /** A second address that belongs to this link. */ section?: string; count?: number };

/** Marks the current page for sighted users and for screen readers alike. */
export function NavLinks({ links, label, look }: { links: NavLink[]; label: string; look: "bar" | "tabs" }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="scrollbar-none -mx-1 min-w-0 overflow-x-auto px-1">
      <ul className={`flex ${look === "bar" ? "gap-0.5" : "gap-5"}`}>
        {links.map((link) => {
          const isInSection = link.section !== undefined && pathname.startsWith(link.section);
          const isCurrent = isInSection || (link.match === "exact" ? pathname === link.href : pathname.startsWith(link.href));
          const style =
            look === "bar"
              ? "rounded-md px-2.5 py-1.5 hover:bg-hover aria-[current=page]:bg-hover"
              : "border-b-2 border-transparent py-2.5 hover:border-line-strong aria-[current=page]:border-ink";
          return (
            <li key={link.href}>
              <Link href={link.href} aria-current={isCurrent ? "page" : undefined} className={`flex items-center gap-1.5 whitespace-nowrap font-medium text-ink-2 transition-colors hover:text-ink aria-[current=page]:text-ink ${style}`}>
                {link.label}
                {link.count !== undefined && link.count > 0 && <span className="rounded-full bg-mark px-1.5 text-xs font-semibold leading-[1.125rem] text-[#0f2a2e]">{link.count}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
