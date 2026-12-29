"use client";

import { useCallback } from "react";
import { AlertCircle, ReceiptText, RefreshCw } from "lucide-react";
import type { BillingEntry, BillingPeriod } from "@contracts/types";
import { mediatorApi } from "@/lib/api";
import { formatDate, formatDateTime, formatPaise } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import { useMediator } from "@/components/MediatorContext";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import MetricStrip from "@/components/ui/MetricStrip";
import StatusPill from "@/components/ui/StatusPill";

export default function MediatorBillingPage() {
  const { refresh } = useMediator();
  const { data, loading, error, reload } = useAsync(() => mediatorApi.billingSummary(), []);

  const reloadAll = useCallback(() => {
    reload();
    void refresh();
  }, [reload, refresh]);

  const invoiceColumns: LedgerColumn<BillingPeriod>[] = [
    {
      key: "period",
      header: "Billing period",
      sortValue: (p) => p.period_start,
      render: (p) => (
        <div>
          <div className="font-mono text-[13px] tabular-nums">
            {formatDate(p.period_start)} → {formatDate(p.period_end)}
          </div>
          <div className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{p.id.slice(0, 8)}</div>
        </div>
      ),
    },
    { key: "deals", header: "Deals", align: "right", sortValue: (p) => p.completed_deal_count, render: (p) => <span className="font-mono text-[13px] tabular-nums">{p.completed_deal_count}</span> },
    { key: "rate", header: "Rate", align: "right", render: (p) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatPaise(p.rate_paise_per_deal)}</span> },
    { key: "amount", header: "Amount", align: "right", sortValue: (p) => p.amount_paise, render: (p) => <span className="font-mono text-[13px] tabular-nums">{formatPaise(p.amount_paise)}</span> },
    { key: "status", header: "Status", sortValue: (p) => p.status, render: (p) => <StatusPill status={p.status} /> },
    {
      key: "due",
      header: "Due / grace",
      sortValue: (p) => p.due_at || "",
      render: (p) => (
        <div>
          <div className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDate(p.due_at)}</div>
          {p.status !== "paid" && p.grace_until ? (
            <div className="text-2xs" style={{ color: p.in_grace ? "var(--status-pending)" : (p.days_overdue || 0) > 0 ? "var(--status-danger)" : "var(--ink-muted)" }}>
              {p.in_grace ? `Grace until ${formatDate(p.grace_until)}` : (p.days_overdue || 0) > 0 ? `${p.days_overdue} days overdue` : `Grace until ${formatDate(p.grace_until)}`}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: "paid",
      header: "Paid",
      render: (p) => (
        <div>
          <div className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDate(p.paid_at)}</div>
          {p.invoice_ref ? <div className="max-w-[140px] truncate font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{p.invoice_ref}</div> : null}
        </div>
      ),
    },
  ];

  const entryColumns: LedgerColumn<BillingEntry>[] = [
    {
      key: "order",
      header: "Order",
      sortValue: (e) => e.marketplace_order_id || "",
      render: (e) => (
        <div>
          <div className="font-mono text-[13px] font-medium tabular-nums">{e.marketplace_order_id || "—"}</div>
          <div className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{e.normalized_order_id}</div>
        </div>
      ),
    },
    { key: "paid_at", header: "Deal paid", sortValue: (e) => e.paid_at || "", render: (e) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDate(e.paid_at)}</span> },
    { key: "locked_at", header: "Ledger locked", sortValue: (e) => e.locked_at, render: (e) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDateTime(e.locked_at)}</span> },
    { key: "amount", header: "Billable", align: "right", sortValue: (e) => e.amount_paise, render: (e) => <span className="font-mono text-[13px] tabular-nums text-[var(--accent)]">{formatPaise(e.amount_paise)}</span> },
  ];

  const openInvoices = data?.open_invoices || [];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Billing & usage ledger</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
            Mirex bills only a SaaS usage fee per verified completed deal. Buyer refunds are never held, escrowed, or routed by Mirex.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={reloadAll} data-testid="billing-refresh">
          <RefreshCw size={13} strokeWidth={1.5} /> Refresh
        </button>
      </div>

      {error ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{error}</span>
          <button type="button" className="link-button ml-auto text-xs" onClick={reloadAll}>
            Retry
          </button>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="mt-4 hairline-card grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-2 px-4 py-4">
              <div className="skeleton w-1/2" />
              <div className="skeleton h-6 w-2/3" />
            </div>
          ))}
        </div>
      ) : data ? (
        <>
          <div className="mt-4">
            <MetricStrip
              items={[
                { label: "Unbilled completed deals", value: data.unbilled_completed_deals, tone: "accent", sub: "Not yet locked into an invoice", testId: "billing-unbilled" },
                { label: "Estimated unbilled", value: formatPaise(data.estimated_unbilled_paise), tone: "accent", sub: `At ${formatPaise(data.rate_paise_per_deal)} / deal`, testId: "billing-estimate" },
                { label: "Rate per verified deal", value: formatPaise(data.rate_paise_per_deal), sub: "Set by platform admin" },
                { label: "Grace window", value: `${data.grace_days} days`, sub: "After invoice due date" },
                { label: "Lock state", value: <StatusPill status={data.lock_state} />, sub: data.lock_state === "none" ? "No billing restrictions" : "See banner above" },
              ]}
            />
          </div>

          {openInvoices.length > 0 ? (
            <div className={data.lock_state === "grace_warning" || data.lock_state === "none" ? "info-banner mt-4" : "error-banner mt-4"} role="status">
              <ReceiptText size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold">
                  {openInvoices.length} open invoice{openInvoices.length === 1 ? "" : "s"} ·{" "}
                  {formatPaise(openInvoices.reduce((acc, inv) => acc + inv.amount_paise, 0))} outstanding
                </div>
                <div className="mt-1 space-y-0.5 text-xs">
                  {openInvoices.map((inv) => (
                    <div key={inv.id} className="font-mono tabular-nums">
                      {formatDate(inv.period_start)} → {formatDate(inv.period_end)} · {inv.completed_deal_count} deals · {formatPaise(inv.amount_paise)} · due {formatDate(inv.due_at)}
                      {inv.grace_until ? ` · grace until ${formatDate(inv.grace_until)}` : ""}
                      {(inv.days_overdue || 0) > 0 ? ` · ${inv.days_overdue}d overdue` : ""}
                    </div>
                  ))}
                </div>
                <div className="mt-1 text-xs opacity-90">
                  {data.lock_state === "soft_locked"
                    ? "Soft-lock active: new campaigns, slot approvals, and bulk seller exports are blocked."
                    : data.lock_state === "hard_locked"
                      ? "Hard-lock active: all write, import, and export actions are blocked."
                      : "Settle the invoice before the grace window ends to avoid a soft-lock."}
                </div>
              </div>
            </div>
          ) : null}

          <section className="mt-6">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold tracking-tight">Unbilled completed deals</h2>
              <span className="text-xs text-[var(--ink-muted)]">Inserted atomically when an order becomes PAID; immutable once invoiced.</span>
            </div>
            <LedgerTable
              columns={entryColumns}
              rows={data.unbilled_entries}
              rowKey={(e) => e.id}
              loading={loading}
              error={null}
              searchPlaceholder="Search order ID…"
              searchText={(e) => [e.marketplace_order_id, e.normalized_order_id].filter(Boolean).join(" ")}
              emptyTitle="No unbilled completed deals"
              emptyHint="Verified completed deals appear here immediately when marked PAID (portal or sheet sync)."
              skeletonRows={3}
              initialSort={{ key: "locked_at", dir: "desc" }}
              ariaLabel="Unbilled completed deals"
            />
          </section>

          <section className="mt-6">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold tracking-tight">Invoices</h2>
              <span className="text-xs text-[var(--ink-muted)]">Monthly snapshots generated by the platform admin from unbilled ledger entries.</span>
            </div>
            <LedgerTable
              columns={invoiceColumns}
              rows={data.invoices}
              rowKey={(p) => p.id}
              loading={loading}
              error={null}
              searchPlaceholder="Search invoice ref, status…"
              searchText={(p) => [p.invoice_ref, p.status, p.period_start, p.period_end].filter(Boolean).join(" ")}
              emptyTitle="No invoices yet"
              emptyHint="Unbilled completed deals roll into a monthly invoice when the platform admin runs invoice generation."
              skeletonRows={3}
              initialSort={{ key: "period", dir: "desc" }}
              ariaLabel="Invoices"
            />
          </section>
        </>
      ) : null}
    </div>
  );
}
