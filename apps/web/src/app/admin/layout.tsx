"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, Building2, LayoutDashboard, LogOut, ReceiptText, ShieldAlert } from "lucide-react";
import type { Principal } from "@contracts/types";
import { ApiError, authApi, errorMessage } from "@/lib/api";

const NAV = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/admin/mediators", label: "Mediators", icon: Building2, exact: false },
  { href: "/admin/billing", label: "Billing", icon: ReceiptText, exact: false },
  { href: "/admin/alerts", label: "Collision Alerts", icon: ShieldAlert, exact: false },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<Principal | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const principal = await authApi.me();
      if (principal.role !== "platform_admin") {
        router.replace("/login");
        return;
      }
      setMe(principal);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace(`/login?next=${encodeURIComponent(pathname)}`);
        return;
      }
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [pathname, router]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const logout = async () => {
    try {
      await authApi.logout();
    } finally {
      router.replace("/login");
    }
  };

  if (loading && !me) {
    return (
      <div className="flex min-h-screen bg-[var(--canvas)]">
        <div className="hidden w-[236px] border-r-[2px] border-[var(--ink)] bg-[var(--ink)] p-4 lg:block">
          <div className="skeleton h-8 w-28" style={{ background: "rgba(255,255,255,0.14)" }} />
          <div className="mt-8 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton h-9 w-full" style={{ background: "rgba(255,255,255,0.12)" }} />
            ))}
          </div>
        </div>
        <div className="flex-1 p-6">
          <div className="skeleton h-8 w-64" />
          <div className="mt-4 skeleton h-28 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--canvas)] px-4">
        <div className="error-banner max-w-md" role="alert">
          <AlertTriangle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{error || "Redirecting to sign in…"}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--canvas)]">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[236px] flex-col border-r-[2px] border-[var(--ink)] bg-[var(--ink)] text-[#fffbf0] lg:flex">
        <div className="flex h-16 shrink-0 items-center gap-2.5 px-4">
                <span className="flex h-9 w-9 rotate-[-3deg] items-center justify-center rounded-xl bg-[var(--red)] shadow-[2px_2px_0_var(--yellow)]">
                  <img src="/mirex-mark-cream.png" alt="" width={128} height={139} className="h-[22px] w-auto" aria-hidden="true" />
                </span>
                <div className="leading-tight">
                  <img src="/mirex-wordmark-cream.png" alt="MIREX" width={480} height={111} className="block h-[15px] w-auto" />
                  <div className="mt-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--yellow)]">Platform Admin</div>
                </div>
        </div>
        <div className="rainbow-bar mx-4 rounded-full" />
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-5">
          <div className="px-2 pb-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-white/40">Control plane</div>
          <nav className="space-y-1.5" aria-label="Admin navigation">
            {NAV.map((item) => {
              const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="relative flex items-center gap-2.5 rounded-full px-3 py-2.5 text-[13px] font-bold no-underline transition-all hover:no-underline"
                  style={{
                    color: active ? "var(--ink)" : "rgba(255,251,240,0.78)",
                    background: active ? "var(--yellow)" : "transparent",
                    border: active ? "1.5px solid var(--ink)" : "1.5px solid transparent",
                    boxShadow: active ? "2px 2px 0 var(--blue)" : undefined,
                  }}
                  aria-current={active ? "page" : undefined}
                >
                  <Icon size={16} strokeWidth={2} style={{ color: active ? "var(--ink)" : "rgba(255,251,240,0.65)" }} />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="shrink-0 border-t border-white/15 p-3">
          <div className="rounded-2xl border-[1.5px] border-[var(--ink)] bg-[#1c1c1c] p-3.5 text-xs shadow-[4px_4px_0_var(--red)]">
            <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--yellow)]">Signed in as</div>
            <div className="mt-1 truncate font-semibold text-white">{me.email}</div>
            <div className="mt-0.5 text-[11px] text-white/55">platform_admin · full override audit trail</div>
          </div>
        </div>
      </aside>

      <div className="lg:pl-[236px]">
        <header className="sticky top-0 z-30 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas)]">
          <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex items-center gap-2.5 lg:hidden">
                <span className="flex h-8 w-8 rotate-[-3deg] items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--ink)]">
                  <img src="/mirex-mark-yellow.png" alt="" width={128} height={139} className="h-[19px] w-auto" aria-hidden="true" />
                </span>
                <img src="/mirex-wordmark-ink.png" alt="MIREX" width={480} height={111} className="h-[14px] w-auto" />
              <span className="rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--red)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-white">
                Admin
              </span>
            </div>
            <div className="hidden min-w-0 items-center gap-2.5 lg:flex">
              <span className="text-[14px] font-extrabold tracking-[-0.02em]">Platform control plane</span>
              <span className="rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--ink-secondary)]">
                Tenant provisioning · billing enforcement
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden max-w-[200px] truncate rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-3 py-1 text-xs font-semibold text-[var(--ink-secondary)] sm:inline">
                {me.email}
              </span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={logout} aria-label="Sign out">
                <LogOut size={13} strokeWidth={2} />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          </div>
          <nav className="flex gap-1.5 overflow-x-auto border-t-[1.5px] border-[var(--ink)] px-4 py-2 lg:hidden" aria-label="Admin navigation mobile">
            {NAV.map((item) => {
              const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="whitespace-nowrap rounded-full border-[1.5px] px-3 py-1.5 text-xs font-bold no-underline transition-colors hover:no-underline"
                  style={{
                    color: active ? "#ffffff" : "var(--ink-secondary)",
                    background: active ? "var(--red)" : "var(--surface)",
                    borderColor: active ? "var(--ink)" : "rgba(17,17,17,0.25)",
                  }}
                  aria-current={active ? "page" : undefined}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="rainbow-bar" />
        </header>
        <main className="mx-auto w-full max-w-[1240px] px-4 py-6 sm:px-6 sm:py-8">{children}</main>
      </div>
    </div>
  );
}
