"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Megaphone,
  MessageCircle,
  ReceiptText,
  ShieldCheck,
} from "lucide-react";
import type { BillingSummary, Principal } from "@contracts/types";
import { ApiError, authApi, errorMessage, mediatorApi } from "@/lib/api";
import { formatPaise, lockTone, STATUS_LABELS } from "@/lib/format";
import { MediatorContext } from "@/components/MediatorContext";
import StatusPill from "@/components/ui/StatusPill";

const NAV = [
  { href: "/mediator", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/mediator/campaigns", label: "Campaigns", icon: Megaphone, exact: false },
  { href: "/mediator/queue", label: "Verification Queue", icon: ListChecks, exact: false },
  { href: "/mediator/followups", label: "Follow-Ups", icon: MessageCircle, exact: false },
  { href: "/mediator/import", label: "Sheet Import", icon: FileSpreadsheet, exact: false },
  { href: "/mediator/exports", label: "Seller Exports", icon: Download, exact: false },
  { href: "/mediator/billing", label: "Billing", icon: ReceiptText, exact: false },
];

const LOCK_COPY: Record<string, string> = {
  grace_warning: "Billing grace window active. Settle open invoices to avoid a soft-lock.",
  soft_locked: "Soft-locked: new campaigns, slot approvals, and seller CSV exports are blocked. Billing receipts and disputes remain available.",
  hard_locked: "Hard-locked: all write, import, and export actions are blocked until a platform admin unlocks this workspace.",
};

export default function MediatorLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<Principal | null>(null);
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const principal = await authApi.me();
      if (principal.role !== "mediator_user") {
        router.replace("/login");
        return;
      }
      setMe(principal);
      try {
        setSummary(await mediatorApi.billingSummary());
      } catch (err) {
        // Verifier role lacks billing.read; the desk still works without the pinned counter.
        if (err instanceof ApiError && err.status === 403) {
          setSummary(null);
        } else if (err instanceof ApiError && err.status === 401) {
          router.replace(`/login?next=${encodeURIComponent(pathname)}`);
          return;
        } else {
          setError(errorMessage(err));
        }
      }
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
    // Only re-run on initial mount / auth identity; pathname refresh handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = useCallback(async () => {
    try {
      setSummary(await mediatorApi.billingSummary());
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) router.replace("/login");
    }
  }, [router]);

  useEffect(() => {
    if (me) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const logout = async () => {
    try {
      await authApi.logout();
    } finally {
      router.replace("/login");
    }
  };

  const ctx = useMemo(() => ({ me, summary, loading, error, refresh }), [me, summary, loading, error, refresh]);

  if (loading && !me) {
    return (
      <div className="flex min-h-screen bg-[var(--canvas)]">
        <div className="hidden w-[220px] border-r border-[var(--hairline)] bg-[var(--surface)] p-4 lg:block">
          <div className="skeleton h-6 w-24" />
          <div className="mt-8 space-y-3">
            {Array.from({ length: 7 }).map((_, i) => (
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

  const lockState = summary?.lock_state || "none";
  const unbilledCount = summary ? summary.unbilled_completed_deals : null;
  const unbilledAmount = summary ? formatPaise(summary.estimated_unbilled_paise) : "—";

  return (
    <MediatorContext.Provider value={ctx}>
      <div className="min-h-screen bg-[var(--canvas)]">
        <aside className="fixed inset-y-0 left-0 z-40 hidden w-[220px] flex-col border-r border-[var(--hairline)] bg-[var(--surface)] lg:flex">
          <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-[var(--hairline)] px-4">
            <span className="flex h-6 w-6 items-center justify-center rounded border border-[var(--accent)] text-[var(--accent)]">
              <ShieldCheck size={13} strokeWidth={1.5} />
            </span>
            <div className="leading-tight">
              <div className="text-sm font-semibold tracking-tight">MIREX</div>
              <div className="text-2xs uppercase tracking-[0.14em] text-[var(--ink-muted)]">Mediator Desk</div>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
            <div className="px-2 pb-1.5 text-2xs font-semibold uppercase tracking-[0.12em] text-[var(--ink-muted)]">Workspace</div>
            <nav className="space-y-0.5" aria-label="Mediator navigation">
              {NAV.map((item) => {
                const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="relative flex items-center gap-2.5 rounded px-2.5 py-2 text-[13px] no-underline transition-colors"
                    style={{
                      color: active ? "var(--ink)" : "var(--ink-secondary)",
                      background: active ? "var(--elevated)" : "transparent",
                    }}
                    aria-current={active ? "page" : undefined}
                    data-testid={`nav-${item.href.split("/").pop() || "overview"}`}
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
            <div className="rounded border border-[var(--hairline)] bg-[var(--canvas)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="eyebrow">Unbilled completed deals</span>
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-semibold leading-7 tabular-nums text-[var(--accent)]" data-testid="unbilled-counter">
                  {unbilledCount === null ? "—" : unbilledCount}
                </span>
                <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]" data-testid="unbilled-estimate">
                  {unbilledAmount}
                </span>
              </div>
              <div className="mt-1 text-2xs text-[var(--ink-muted)]">
                {summary ? `At ${formatPaise(summary.rate_paise_per_deal)} / verified deal` : "Billing restricted for this role"}
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                {summary ? <StatusPill status={lockState} tone={lockTone(lockState)} /> : null}
                <Link href="/mediator/billing" className="text-2xs text-[var(--accent-secondary)]">
                  Billing →
                </Link>
              </div>
            </div>
          </div>
        </aside>

        <div className="lg:pl-[220px]">
          <header className="sticky top-0 z-30 border-b border-[var(--hairline)] bg-[var(--surface)]">
            <div className="flex h-[52px] items-center justify-between gap-3 px-4">
              <div className="flex min-w-0 items-center gap-2 lg:hidden">
                <span className="flex h-6 w-6 items-center justify-center rounded border border-[var(--accent)] text-[var(--accent)]">
                  <ShieldCheck size={13} strokeWidth={1.5} />
                </span>
                <span className="text-sm font-semibold tracking-tight">MIREX</span>
              </div>
              <div className="hidden min-w-0 lg:block">
                <span className="truncate text-sm font-medium text-[var(--ink)]">{me.display_name || "Mediator"}</span>
                <span className="ml-2 text-2xs uppercase tracking-[0.1em] text-[var(--ink-muted)]">{me.user_role}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 rounded border border-[var(--hairline)] bg-[var(--canvas)] px-2 py-1 lg:hidden" title="Unbilled completed deals">
                  <span className="font-mono text-[13px] font-semibold tabular-nums text-[var(--accent)]" data-testid="unbilled-counter-mobile">
                    {unbilledCount === null ? "—" : unbilledCount}
                  </span>
                  <span className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{unbilledAmount}</span>
                </div>
                {summary ? <StatusPill status={lockState} tone={lockTone(lockState)} label={STATUS_LABELS[lockState] || lockState} /> : null}
                <button type="button" className="btn btn-sm btn-ghost" onClick={logout} aria-label="Sign out">
                  <LogOut size={13} strokeWidth={1.5} />
                  <span className="hidden sm:inline">Sign out</span>
                </button>
              </div>
            </div>
            <nav className="flex gap-1 overflow-x-auto border-t border-[var(--hairline)] px-3 py-1.5 lg:hidden" aria-label="Mediator navigation mobile">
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

          {summary && lockState !== "none" ? (
            <div
              className={lockState === "grace_warning" ? "info-banner mx-4 mt-3" : "error-banner mx-4 mt-3"}
              role="status"
              data-testid="lock-banner"
            >
              <AlertTriangle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <span>{LOCK_COPY[lockState]}</span>
            </div>
          ) : null}

          <main className="mx-auto w-full max-w-[1200px] px-4 py-5">{children}</main>
        </div>
      </div>
    </MediatorContext.Provider>
  );
}
