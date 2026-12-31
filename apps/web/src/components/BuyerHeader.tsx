"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { authApi } from "@/lib/api";
import { useAsync } from "@/lib/hooks";

const LINKS = [
  { href: "/deals", label: "Deals" },
  { href: "/orders", label: "Orders" },
];

export default function BuyerHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { data: me } = useAsync(() => authApi.me(), []);

  const logout = async () => {
    try {
      await authApi.logout();
    } finally {
      router.replace("/login");
    }
  };

  return (
    <header className="sticky top-0 z-30 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas)]">
      <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-3 sm:gap-5">
          <Link href="/deals" className="flex items-center gap-2 text-[var(--ink)] no-underline hover:no-underline">
                <span className="flex h-9 w-9 rotate-[-3deg] items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--ink)] shadow-[2px_2px_0_var(--blue)]">
                  <img src="/mirex-mark-yellow.png" alt="" width={128} height={139} className="h-[22px] w-auto" aria-hidden="true" />
                </span>
                <img src="/mirex-wordmark-ink.png" alt="MIREX" width={480} height={111} className="h-[15px] w-auto" />
            <span className="hidden rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--yellow)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--ink)] sm:inline">
              Buyer
            </span>
          </Link>
          <nav
            className="flex items-center gap-0.5 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] p-0.5 shadow-[2px_2px_0_var(--ink)]"
            aria-label="Buyer navigation"
          >
            {LINKS.map((l) => {
              const active = pathname === l.href || (l.href === "/orders" && pathname.startsWith("/orders"));
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  className="rounded-full px-3 py-1.5 text-[12.5px] font-bold no-underline transition-colors hover:no-underline sm:px-3.5"
                  style={{
                    color: active ? "#ffffff" : "var(--ink-secondary)",
                    background: active ? "var(--blue-deep)" : "transparent",
                    boxShadow: active ? "1.5px 1.5px 0 var(--ink)" : undefined,
                  }}
                  aria-current={active ? "page" : undefined}
                >
                  {l.label}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden max-w-[180px] truncate rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-3 py-1 text-xs font-semibold text-[var(--ink-secondary)] sm:inline">
            {me?.display_name || me?.email || me?.phone || "Buyer"}
          </span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={logout} aria-label="Sign out">
            <LogOut size={13} strokeWidth={2} />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </div>
      <div className="rainbow-bar" />
    </header>
  );
}
