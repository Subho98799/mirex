"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Loader2, ReceiptText } from "lucide-react";
import type { BillingPeriod } from "@contracts/types";
import { adminApi, errorMessage } from "@/lib/api";
import { formatDate, formatPaise, isoDate, shortId } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import MetricStrip from "@/components/ui/MetricStrip";
import SlideDrawer from "@/components/ui/SlideDrawer";
import StatusPill from "@/components/ui/StatusPill";

export default function AdminBillingPage() {
  const { data, loading, error, reload } = useAsync(
    () => Promise.all([adminApi.billing(), adminApi.mediators()]).then(([b, m]) => ({ billing: b, mediators: m.mediators })),
    [],
  );

  const [mediatorId, setMediatorId] = useState("");
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genSuccess, setGenSuccess] = useState<string | null>(null);

  const [marking, setMarking] = useState<BillingPeriod | null>(null);
  const [invoiceRef, setInvoiceRef] = useState("");
  const [markBusy, setMarkBusy] = useState(false);
  const [markError, setMarkError] = useState<string | null>(null);

  useEffect(() => {
    if (!mediatorId && data?.mediators.length) setMediatorId(data.mediators[0].id);
  }, [data, mediatorId]);

  const generate = async (e: FormEvent) => {
    e.preventDefault();
    if (!mediatorId) {
      setGenError("Select a mediator.");
      return;
    }
    if ((periodStart && !periodEnd) || (!periodStart && periodEnd)) {
      setGenError("Provide both period start and period end, or leave both blank to invoice the prior calendar month.");
      return;
    }
    setGenerating(true);
    setGenError(null);
    setGenSuccess(null);
    try {
      const res = await adminApi.generateInvoice({
        mediator_id: mediatorId,
        period_start: periodStart || undefined,
        period_end: periodEnd || undefined,
      });
      setGenSuccess(`Invoice generated: ${res.billing_period.completed_deal_count} deals · ${formatPaise(res.billing_period.amount_paise)}.`);
      reload();
    } catch (err) {
      setGenError(errorMessage(err));
    } finally {
      setGenerating(false);
    }
  };

  const openMarkPaid = (p: BillingPeriod) => {
    setMarking(p);
    setInvoiceRef("");
    setMarkError(null);
  };

  const markPaid = async (e: FormEvent) => {
    e.preventDefault();
    if (!marking) return;
    setMarkBusy(true);
    setMarkError(null);
    try {
      await adminApi.markPaid(marking.id, invoiceRef.trim() || undefined);
      setMarking(null);
      reload();
    } catch (err) {
      setMarkError(errorMessage(err));
    } finally {
      setMarkBusy(false);
    }
  };

  const columns: LedgerColumn<BillingPeriod>[] = [
    {
      key: "mediator",
      header: "Mediator",
      sortValue: (p) => p.mediator_name || "",
      render: (p) => (
        <div>
          <div className="text-[13px] font-medium">{p.mediator_name}</div>
          <div className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{shortId(p.id)}</div>
        </div>
      ),
    },
    {
      key: "period",
      header: "Period",
      sortValue: (p) => p.period_start,
      render: (p) => (
        <span className="font-mono text-xs tabular-nums">
          {formatDate(p.period_start)} → {formatDate(p.period_end)}
        </span>
      ),
    },
    { key: "deals", header: "Deals", align: "right", sortValue: (p) => p.completed_deal_count, render: (p) => <span className="font-mono text-[13px] tabular-nums">{p.completed_deal_count}</span> },
    { key: "rate", header: "Rate", align: "right", render: (p) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatPaise(p.rate_paise_per_deal)}</span> },
    { key: "amount", header: "Amount", align: "right", sortValue: (p) => p.amount_paise, render: (p) => <span className="font-mono text-[13px] tabular-nums">{formatPaise(p.amount_paise)}</span> },
    { key: "status", header: "Status", sortValue: (p) => p.status, render: (p) => <StatusPill status={p.status} /> },
    {
      key: "due",
      header: "Due",
      sortValue: (p) => p.due_at || "",
      render: (p) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDate(p.due_at)}</span>,
    },
    {
      key: "paid",
      header: "Paid / ref",
      render: (p) => (
        <div>
          <div className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDate(p.paid_at)}</div>
          {p.invoice_ref ? <div className="max-w-[130px] truncate font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{p.invoice_ref}</div> : null}
        </div>
      ),
    },
    {
      key: "action",
      header: "",
      align: "right",
      render: (p) =>
        p.status === "paid" ? (
          <span className="text-2xs text-[var(--status-paid)]">Settled</span>
        ) : (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => openMarkPaid(p)} data-testid="mark-invoice-paid-button">
            Mark paid
          </button>
        ),
    },
  ];

  const summary = data?.billing.summary;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Usage billing</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
            Snapshot unbilled completed deals into immutable monthly invoices. Invoice generation attaches ledger entries so they can never be re-billed.
          </p>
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
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-2 px-4 py-4">
              <div className="skeleton w-1/2" />
              <div className="skeleton h-6 w-2/3" />
            </div>
          ))}
        </div>
      ) : summary ? (
        <div className="mt-4">
          <MetricStrip
            items={[
              { label: "Total invoiced", value: formatPaise(summary.total_invoiced_paise), sub: "All non-draft periods" },
              { label: "Outstanding", value: formatPaise(summary.outstanding_paise), tone: summary.outstanding_paise > 0 ? "pending" : "default", sub: "Unpaid invoices" },
              { label: "Collected", value: formatPaise(summary.total_paid_paise), tone: "paid", sub: "Paid invoices" },
              { label: "Unbilled completed deals", value: summary.unbilled_completed_deals, tone: "accent", sub: formatPaise(summary.unbilled_amount_paise), testId: "admin-unbilled" },
            ]}
          />
        </div>
      ) : null}

      <section className="hairline-card mt-5 p-4">
        <div className="flex items-center gap-2">
          <ReceiptText size={15} strokeWidth={1.5} className="text-[var(--accent)]" />
          <h2 className="text-sm font-semibold tracking-tight">Generate invoice</h2>
        </div>
        <p className="mt-1 text-xs text-[var(--ink-muted)]">
          Leave both dates blank to invoice the prior calendar month (Asia/Kolkata). Provide both dates to invoice any explicit window. Only unbilled ledger entries are snapshotted.
        </p>
        {genError ? (
          <div className="error-banner mt-3" role="alert">
            <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <span>{genError}</span>
          </div>
        ) : null}
        {genSuccess ? (
          <div className="success-banner mt-3" role="status">
            <CheckCircle2 size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <span>{genSuccess}</span>
          </div>
        ) : null}
        <form onSubmit={generate} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
          <div>
            <label htmlFor="inv-mediator" className="eyebrow mb-1.5 block">
              Mediator
            </label>
            <select id="inv-mediator" data-testid="invoice-mediator" value={mediatorId} onChange={(e) => setMediatorId(e.target.value)} className="w-full">
              {(data?.mediators || []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.unbilled_completed_deals} unbilled)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="inv-start" className="eyebrow mb-1.5 block">
              Period start
            </label>
            <input id="inv-start" data-testid="invoice-period-start" type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} className="w-full font-mono tabular-nums" />
          </div>
          <div>
            <label htmlFor="inv-end" className="eyebrow mb-1.5 block">
              Period end
            </label>
            <input id="inv-end" data-testid="invoice-period-end" type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} className="w-full font-mono tabular-nums" />
          </div>
          <button type="submit" className="btn btn-primary" disabled={generating} data-testid="invoice-generate">
            {generating ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <ReceiptText size={13} strokeWidth={1.5} />}
            {generating ? "Generating…" : "Generate invoice"}
          </button>
        </form>
      </section>

      <section className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight">Billing periods</h2>
          <span className="text-xs text-[var(--ink-muted)]">Ledger entries attached to a period are immutable at the database layer.</span>
        </div>
        <LedgerTable
          columns={columns}
          rows={data?.billing.periods || []}
          rowKey={(p) => p.id}
          loading={loading}
          error={null}
          searchPlaceholder="Search mediator, status, invoice ref…"
          searchText={(p) => [p.mediator_name, p.status, p.invoice_ref, p.period_start, p.period_end].filter(Boolean).join(" ")}
          emptyTitle="No invoices generated yet"
          emptyHint="Generate an invoice once mediators have unbilled completed deals in the selected period."
          skeletonRows={3}
          initialSort={{ key: "period", dir: "desc" }}
          ariaLabel="Billing periods"
        />
      </section>

      <SlideDrawer
        open={Boolean(marking)}
        onClose={() => setMarking(null)}
        title="Mark invoice paid"
        subtitle={marking ? `${marking.mediator_name} · ${formatPaise(marking.amount_paise)}` : undefined}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="btn" onClick={() => setMarking(null)}>
              Cancel
            </button>
            <button type="submit" form="mark-invoice-form" className="btn btn-primary" disabled={markBusy} data-testid="mark-invoice-submit">
              {markBusy ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
              {markBusy ? "Saving…" : "Confirm payment"}
            </button>
          </div>
        }
      >
        {marking ? (
          <form id="mark-invoice-form" onSubmit={markPaid} className="space-y-4">
            {markError ? (
              <div className="error-banner" role="alert">
                <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <span>{markError}</span>
              </div>
            ) : null}
            <div className="hairline-panel rounded p-3 text-xs">
              <div className="flex justify-between py-1">
                <span className="text-[var(--ink-muted)]">Period</span>
                <span className="font-mono tabular-nums">
                  {formatDate(marking.period_start)} → {formatDate(marking.period_end)}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-[var(--ink-muted)]">Completed deals</span>
                <span className="font-mono tabular-nums">{marking.completed_deal_count}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-[var(--ink-muted)]">Invoice amount</span>
                <span className="font-mono tabular-nums text-[var(--status-paid)]">{formatPaise(marking.amount_paise)}</span>
              </div>
            </div>
            <div>
              <label htmlFor="mi-ref" className="eyebrow mb-1.5 block">
                Invoice / payment reference
              </label>
              <input id="mi-ref" data-testid="mark-invoice-ref" value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} placeholder={`e.g. INV-${isoDate().slice(0, 7)}-${marking.id.slice(0, 4)}`} className="w-full font-mono tabular-nums" />
            </div>
            <p className="text-xs text-[var(--ink-muted)]">Marking paid does not automatically unlock the mediator. Use the Unlock control on the Mediators page after confirming settlement.</p>
          </form>
        ) : null}
      </SlideDrawer>
    </div>
  );
}
