"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, Building2, LayoutDashboard, LogOut, ReceiptText, ShieldAlert, ShieldCheck } from "lucide-react";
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
        <div className="hidden w-[220px] border-r border-[var(--hairline)] bg-[var(--surface)] p-4 lg:block">
          <div className="skeleton h-6 w-24" />
          <div className="mt-8 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton h-8 w-full" />
            ))}
          </div>
        </div>
        <div className="flex-1 p-6">
          <div className="skeleton h-7 w-56" />
          <div className="mt-4 skeleton h-24 w-full" />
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
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[220px] flex-col border-r border-[var(--hairline)] bg-[var(--surface)] lg:flex">
        <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-[var(--hairline)] px-4">
          <span className="flex h-6 w-6 items-center justify-center rounded border border-[var(--accent)] text-[var(--accent)]">
            <ShieldCheck size={13} strokeWidth={1.5} />
          </span>
          <div className="leading-tight">
            <div className="text-sm font-semibold tracking-tight">MIREX</div>
            <div className="text-2xs uppercase tracking-[0.14em] text-[var(--ink-muted)]">Platform Admin</div>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
          <div className="px-2 pb-1.5 text-2xs font-semibold uppercase tracking-[0.12em] text-[var(--ink-muted)]">Control plane</div>
          <nav className="space-y-0.5" aria-label="Admin navigation">
            {NAV.map((item) => {
              const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="relative flex items-center gap-2.5 rounded px-2.5 py-2 text-[13px] no-underline"
                  style={{ color: active ? "var(--ink)" : "var(--ink-secondary)", background: active ? "var(--elevated)" : "transparent" }}
                  aria-current={active ? "page" : undefined}
                >
                  {active ? <span className="absolute inset-y-1.5 left-0 w-[2px] rounded bg-[var(--accent)]" aria-hidden="true" /> : null}
                  <Icon size={15} strokeWidth={1.5} className={active ? "text-[var(--accent)]" : "text-[var(--ink-muted)]"} />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="shrink-0 border-t border-[var(--hairline)] p-3">
          <div className="rounded border border-[var(--hairline)] bg-[var(--canvas)] p-3 text-xs">
            <div className="eyebrow">Signed in as</div>
            <div className="mt-1 truncate text-[var(--ink-secondary)]">{me.email}</div>
            <div className="mt-0.5 text-2xs text-[var(--ink-muted)]">platform_admin · full override audit trail</div>
          </div>
        </div>
      </aside>

      <div className="lg:pl-[220px]">
        <header className="sticky top-0 z-30 border-b border-[var(--hairline)] bg-[var(--surface)]">
          <div className="flex h-[52px] items-center justify-between gap-3 px-4">
            <div className="flex items-center gap-2 lg:hidden">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-[var(--accent)] text-[var(--accent)]">
                <ShieldCheck size={13} strokeWidth={1.5} />
              </span>
              <span className="text-sm font-semibold tracking-tight">MIREX</span>
              <span className="text-2xs uppercase tracking-[0.12em] text-[var(--ink-muted)]">Admin</span>
            </div>
            <div className="hidden min-w-0 lg:block">
              <span className="text-sm font-medium">Platform control plane</span>
              <span className="ml-2 text-2xs uppercase tracking-[0.1em] text-[var(--ink-muted)]">Tenant provisioning · billing enforcement</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden max-w-[200px] truncate text-xs text-[var(--ink-secondary)] sm:inline">{me.email}</span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={logout} aria-label="Sign out">
                <LogOut size={13} strokeWidth={1.5} />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto border-t border-[var(--hairline)] px-3 py-1.5 lg:hidden" aria-label="Admin navigation mobile">
            {NAV.map((item) => {
              const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="whitespace-nowrap rounded px-2.5 py-1.5 text-xs no-underline"
                  style={{ color: active ? "var(--ink)" : "var(--ink-secondary)", background: active ? "var(--elevated)" : "transparent" }}
                  aria-current={active ? "page" : undefined}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </header>
        <main className="mx-auto w-full max-w-[1200px] px-4 py-5">{children}</main>
      </div>
    </div>
  );
}
