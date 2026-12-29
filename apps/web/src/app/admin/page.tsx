"use client";

import Link from "next/link";
import { AlertCircle, ArrowRight, Building2, ReceiptText, ShieldAlert } from "lucide-react";
import type { AuditLog } from "@contracts/types";
import { adminApi } from "@/lib/api";
import { formatDate, formatDateTime, formatPaise, shortId } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import MetricStrip from "@/components/ui/MetricStrip";

export default function AdminOverviewPage() {
  const { data, loading, error, reload } = useAsync(() => adminApi.overview(), []);

  const auditColumns: LedgerColumn<AuditLog>[] = [
    {
      key: "time",
      header: "Time",
      sortValue: (a) => a.created_at,
      render: (a) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDateTime(a.created_at)}</span>,
    },
    {
      key: "mediator",
      header: "Mediator",
      sortValue: (a) => a.mediator_name || "",
      render: (a) => <span className="text-xs text-[var(--ink-secondary)]">{a.mediator_name || "Platform"}</span>,
    },
    {
      key: "action",
      header: "Action",
      sortValue: (a) => a.action,
      render: (a) => <span className="font-mono text-xs tabular-nums text-[var(--ink)]">{a.action}</span>,
    },
    {
      key: "entity",
      header: "Entity",
      render: (a) => (
        <span className="text-xs text-[var(--ink-secondary)]">
          {a.entity_type} <span className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{shortId(a.entity_id)}</span>
        </span>
      ),
    },
    {
      key: "actor",
      header: "Actor",
      render: (a) => <span className="text-xs text-[var(--ink-muted)]">{a.actor_type}</span>,
    },
    {
      key: "source",
      header: "Source",
      render: (a) => <span className="font-mono text-2xs uppercase tabular-nums text-[var(--ink-muted)]">{a.source}</span>,
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Platform overview</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">Cross-tenant health for Mirex: usage billing, lock enforcement, and anonymized collision alerts.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/mediators" className="btn btn-sm">
            <Building2 size={13} strokeWidth={1.5} /> Mediators
          </Link>
          <Link href="/admin/billing" className="btn btn-sm">
            <ReceiptText size={13} strokeWidth={1.5} /> Billing
          </Link>
          <Link href="/admin/alerts" className="btn btn-sm">
            <ShieldAlert size={13} strokeWidth={1.5} /> Alerts
          </Link>
        </div>
      </div>

      {error ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{error}</span>
          <button type="button" className="link-button ml-auto text-xs" onClick={reload}>
            Retry
          </button>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="mt-4 hairline-card grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
          {Array.from({ length: 8 }).map((_, i) => (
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
                { label: "Mediators", value: `${data.mediators_active}/${data.mediators_total}`, sub: `${data.mediators_locked} billing-locked`, tone: data.mediators_locked > 0 ? "pending" : "default" },
                { label: "Buyers", value: data.buyers_total, sub: "OTP-authenticated accounts" },
                { label: "Orders", value: data.orders_total, sub: `${data.orders_paid} PAID` },
                { label: "Unbilled completed deals", value: data.unbilled_completed_deals, tone: "accent", sub: formatPaise(data.unbilled_amount_paise), testId: "overview-unbilled" },
                { label: "Open invoices", value: data.open_invoice_count, tone: data.open_invoice_count > 0 ? "pending" : "default", sub: formatPaise(data.open_invoice_amount_paise) },
                { label: "Paid invoices", value: formatPaise(data.paid_invoice_amount_paise), tone: "paid", sub: "Collected SaaS usage" },
                { label: "Collision alerts", value: data.collision_alert_count, tone: data.collision_alert_count > 0 ? "danger" : "default", sub: "Anonymized aggregates" },
              ]}
            />
          </div>

          <section className="mt-6">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold tracking-tight">Recent audit activity</h2>
              <Link href="/admin/alerts" className="inline-flex items-center gap-1 text-xs">
                Open audit log viewer <ArrowRight size={12} strokeWidth={1.5} />
              </Link>
            </div>
            <LedgerTable
              columns={auditColumns}
              rows={data.recent_audit}
              rowKey={(a) => a.id}
              loading={loading}
              error={null}
              searchable
              searchPlaceholder="Search action, entity, mediator…"
              searchText={(a) => [a.action, a.entity_type, a.mediator_name, a.actor_type, a.source].filter(Boolean).join(" ")}
              emptyTitle="No audit activity yet"
              skeletonRows={5}
              ariaLabel="Recent audit activity"
            />
          </section>
        </>
      ) : null}
    </div>
  );
}
