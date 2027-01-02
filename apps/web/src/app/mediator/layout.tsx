"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  Layers,
  ListChecks,
  LogOut,
  Megaphone,
  MessageCircle,
  ReceiptText,
} from "lucide-react";
import type { BillingSummary, Principal } from "@contracts/types";
import { ApiError, authApi, errorMessage, mediatorApi } from "@/lib/api";
import { formatPaise, lockTone, STATUS_LABELS } from "@/lib/format";
import { MediatorContext } from "@/components/MediatorContext";
import StatusPill from "@/components/ui/StatusPill";

const NAV = [
  { href: "/mediator", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/mediator/submissions", label: "Submissions", icon: Layers, exact: false },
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
        <div className="hidden w-[236px] border-r-[2px] border-[var(--ink)] bg-[var(--ink)] p-4 lg:block">
          <div className="skeleton h-8 w-28" style={{ background: "rgba(255,255,255,0.14)" }} />
          <div className="mt-8 space-y-3">
            {Array.from({ length: 7 }).map((_, i) => (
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

  const lockState = summary?.lock_state || "none";
  const unbilledCount = summary ? summary.unbilled_completed_deals : null;
  const unbilledAmount = summary ? formatPaise(summary.estimated_unbilled_paise) : "—";

  return (
    <MediatorContext.Provider value={ctx}>
      <div className="min-h-screen bg-[var(--canvas)]">
        <aside className="fixed inset-y-0 left-0 z-40 hidden w-[236px] flex-col border-r-[2px] border-[var(--ink)] bg-[var(--ink)] text-[#fffbf0] lg:flex">
          <div className="flex h-16 shrink-0 items-center gap-2.5 px-4">
                <span className="flex h-9 w-9 rotate-[-3deg] items-center justify-center rounded-xl bg-[var(--yellow)] shadow-[2px_2px_0_var(--blue)]">
                  <img src="/mirex-mark-ink.png" alt="" width={128} height={139} className="h-[22px] w-auto" aria-hidden="true" />
                </span>
                <div className="leading-tight">
                  <img src="/mirex-wordmark-cream.png" alt="MIREX" width={480} height={111} className="block h-[15px] w-auto" />
                  <div className="mt-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--yellow)]">Mediator Desk</div>
                </div>
          </div>
          <div className="rainbow-bar mx-4 rounded-full" />
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-5">
            <div className="px-2 pb-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-white/40">Workspace</div>
            <nav className="space-y-1.5" aria-label="Mediator navigation">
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
                    data-testid={`nav-${item.href.split("/").pop() || "overview"}`}
                  >
                    <Icon size={16} strokeWidth={2} style={{ color: active ? "var(--ink)" : "rgba(255,251,240,0.65)" }} />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="shrink-0 border-t border-white/15 p-3">
            <div className="rounded-2xl border-[1.5px] border-[var(--ink)] bg-[var(--yellow)] p-3.5 text-[var(--ink)] shadow-[4px_4px_0_var(--blue)]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--ink-secondary)]">Unbilled completed deals</span>
                <span className="h-2 w-2 rounded-full border border-[var(--ink)] bg-[var(--red)]" aria-hidden="true" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="font-mono text-[30px] font-semibold leading-8 tabular-nums text-[var(--ink)]" data-testid="unbilled-counter">
                  {unbilledCount === null ? "—" : unbilledCount}
                </span>
                <span className="font-mono text-xs font-semibold tabular-nums text-[var(--ink-secondary)]" data-testid="unbilled-estimate">
                  {unbilledAmount}
                </span>
              </div>
              <div className="mt-1 text-[11px] font-semibold text-[var(--ink-secondary)]">
                {summary ? `At ${formatPaise(summary.rate_paise_per_deal)} / verified deal` : "Billing restricted for this role"}
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                {summary ? <StatusPill status={lockState} tone={lockTone(lockState)} /> : null}
                <Link href="/mediator/billing" className="text-2xs font-extrabold text-[var(--ink)] underline decoration-2 underline-offset-2">
                  Billing →
                </Link>
              </div>
            </div>
          </div>
        </aside>

        <div className="lg:pl-[236px]">
          <header className="sticky top-0 z-30 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas)]">
            <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6">
              <div className="flex min-w-0 items-center gap-2.5 lg:hidden">
                <span className="flex h-8 w-8 rotate-[-3deg] items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--ink)]">
                  <img src="/mirex-mark-yellow.png" alt="" width={128} height={139} className="h-[19px] w-auto" aria-hidden="true" />
                </span>
                <img src="/mirex-wordmark-ink.png" alt="MIREX" width={480} height={111} className="h-[14px] w-auto" />
              </div>
              <div className="hidden min-w-0 items-center gap-2.5 lg:flex">
                <span className="truncate text-[14px] font-extrabold tracking-[-0.02em] text-[var(--ink)]">{me.display_name || "Mediator"}</span>
                <span className="rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--ink-secondary)]">
                  {me.user_role}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div
                  className="flex items-center gap-1.5 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--yellow)] px-2.5 py-1 shadow-[2px_2px_0_var(--ink)] lg:hidden"
                  title="Unbilled completed deals"
                >
                  <span className="font-mono text-[13px] font-bold tabular-nums text-[var(--ink)]" data-testid="unbilled-counter-mobile">
                    {unbilledCount === null ? "—" : unbilledCount}
                  </span>
                  <span className="font-mono text-2xs font-semibold tabular-nums text-[var(--ink-secondary)]">{unbilledAmount}</span>
                </div>
                {summary ? <StatusPill status={lockState} tone={lockTone(lockState)} label={STATUS_LABELS[lockState] || lockState} /> : null}
                <button type="button" className="btn btn-sm btn-ghost" onClick={logout} aria-label="Sign out">
                  <LogOut size={13} strokeWidth={2} />
                  <span className="hidden sm:inline">Sign out</span>
                </button>
              </div>
            </div>
            <nav className="flex gap-1.5 overflow-x-auto border-t-[1.5px] border-[var(--ink)] px-4 py-2 lg:hidden" aria-label="Mediator navigation mobile">
              {NAV.map((item) => {
                const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="whitespace-nowrap rounded-full border-[1.5px] px-3 py-1.5 text-xs font-bold no-underline transition-colors hover:no-underline"
                    style={{
                      color: active ? "#ffffff" : "var(--ink-secondary)",
                      background: active ? "var(--blue-deep)" : "var(--surface)",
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

          {summary && lockState !== "none" ? (
            <div
              className={lockState === "grace_warning" ? "info-banner mx-4 mt-4 sm:mx-6" : "error-banner mx-4 mt-4 sm:mx-6"}
              role="status"
              data-testid="lock-banner"
            >
              <AlertTriangle size={16} strokeWidth={2} className="mt-0.5 shrink-0" />
              <span>{LOCK_COPY[lockState]}</span>
            </div>
          ) : null}

          <main className="mx-auto w-full max-w-[1240px] px-4 py-6 sm:px-6 sm:py-8">{children}</main>
        </div>
      </div>
    </MediatorContext.Provider>
  );
}
