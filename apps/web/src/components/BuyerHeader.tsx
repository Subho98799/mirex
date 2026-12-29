"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, ShieldCheck } from "lucide-react";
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
    <header className="sticky top-0 z-30 border-b border-[var(--hairline)] bg-[var(--surface)]">
      <div className="mx-auto flex h-12 w-full max-w-5xl items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-4">
          <Link href="/deals" className="flex items-center gap-2 text-[var(--ink)] no-underline">
            <span className="flex h-6 w-6 items-center justify-center rounded border border-[var(--accent)] text-[var(--accent)]">
              <ShieldCheck size={13} strokeWidth={1.5} />
            </span>
            <span className="text-sm font-semibold tracking-tight">MIREX</span>
            <span className="hidden text-2xs uppercase tracking-[0.12em] text-[var(--ink-muted)] sm:inline">Buyer</span>
          </Link>
          <nav className="flex items-center gap-1" aria-label="Buyer navigation">
            {LINKS.map((l) => {
              const active = pathname === l.href || (l.href === "/orders" && pathname.startsWith("/orders"));
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  className="relative px-2.5 py-1.5 text-[13px] no-underline"
                  style={{ color: active ? "var(--ink)" : "var(--ink-secondary)" }}
                  aria-current={active ? "page" : undefined}
                >
                  {l.label}
                  {active ? <span className="absolute inset-x-2 -bottom-[9px] h-[2px] bg-[var(--accent)]" aria-hidden="true" /> : null}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden max-w-[180px] truncate text-xs text-[var(--ink-secondary)] sm:inline">{me?.display_name || me?.email || me?.phone || "Buyer"}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={logout} aria-label="Sign out">
            <LogOut size={13} strokeWidth={1.5} />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
