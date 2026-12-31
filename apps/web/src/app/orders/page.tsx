"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertCircle, ArrowRight } from "lucide-react";
import type { BuyerOrdersResponse, Order } from "@contracts/types";
import { ApiError, buyerApi, errorMessage } from "@/lib/api";
import { formatDate, formatPaise, ORDER_STATUS_LABELS, PLATFORM_LABELS, REVIEW_TYPE_LABELS, shortId } from "@/lib/format";
import BuyerHeader from "@/components/BuyerHeader";
import CsvAction from "@/components/ui/CsvAction";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import MetricStrip from "@/components/ui/MetricStrip";
import StatusPill from "@/components/ui/StatusPill";

export default function OrdersPage() {
  const router = useRouter();
  const [data, setData] = useState<BuyerOrdersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await buyerApi.orders());
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace("/login?next=/orders");
        return;
      }
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: LedgerColumn<Order>[] = [
    {
      key: "order",
      header: "Order",
      sortValue: (o) => o.created_at,
      render: (o) => (
        <div className="min-w-0">
          <div className="font-mono text-[13px] font-medium tabular-nums text-[var(--ink)]">
            {o.marketplace_order_id || shortId(o.id, 12)}
          </div>
          <div className="max-w-[260px] truncate text-xs text-[var(--ink-muted)]">{o.campaign_title}</div>
        </div>
      ),
    },
    {
      key: "mediator",
      header: "Mediator",
      sortValue: (o) => o.mediator_name || "",
      render: (o) => <span className="text-[13px] text-[var(--ink-secondary)]">{o.mediator_name || "—"}</span>,
    },
    {
      key: "type",
      header: "Platform / review",
      render: (o) => (
        <span className="text-xs text-[var(--ink-secondary)]">
          {PLATFORM_LABELS[o.platform || ""] || o.platform || "—"} · {REVIEW_TYPE_LABELS[o.review_type || ""] || o.review_type || "—"}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortValue: (o) => o.status,
      render: (o) => <StatusPill status={o.status} />,
    },
    {
      key: "paid",
      header: "Paid",
      align: "right",
      sortValue: (o) => o.paid_amount_paise,
      render: (o) => <span className="font-mono text-[13px] tabular-nums">{formatPaise(o.paid_amount_paise)}</span>,
    },
    {
      key: "refund",
      header: "Refund",
      align: "right",
      sortValue: (o) => o.expected_refund_paise,
      render: (o) => (
        <span className="font-mono text-[13px] tabular-nums" style={{ color: o.status === "PAID" ? "var(--status-paid)" : "var(--ink)" }}>
          {formatPaise(o.expected_refund_paise)}
        </span>
      ),
    },
    {
      key: "dates",
      header: "Payout / due",
      sortValue: (o) => o.paid_at || o.return_due_at || "",
      render: (o) =>
        o.status === "PAID" ? (
          <div>
            <div className="text-xs text-[var(--ink-secondary)]">{formatDate(o.paid_at)}</div>
            {o.payout_ref ? <div className="max-w-[150px] truncate font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{o.payout_ref}</div> : null}
          </div>
        ) : (
          <div>
            <div className="text-xs text-[var(--ink-secondary)]">Due {formatDate(o.return_due_at)}</div>
            <div className="text-2xs text-[var(--ink-muted)]">{ORDER_STATUS_LABELS[o.status] || o.status}</div>
          </div>
        ),
    },
    {
      key: "open",
      header: "",
      align: "right",
      render: (o) => (
        <Link href={`/orders/${o.id}`} className="inline-flex items-center gap-1 text-xs text-[var(--accent-secondary)]" onClick={(e) => e.stopPropagation()}>
          Open <ArrowRight size={12} strokeWidth={1.5} />
        </Link>
      ),
    },
  ];

  const summary = data?.summary;

  return (
    <div className="min-h-screen bg-[var(--canvas)]">
      <BuyerHeader />
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <span className="sticker rotate-[-2deg] !bg-[var(--green)] !text-white">Order ledger</span>
            <h1 className="mt-4 page-title">Every deal, every proof, in one place.</h1>
            <p className="mt-2 text-[14px] font-medium leading-6 text-[var(--ink-secondary)]">
              Track proof status and off-platform refund settlements for every deal you requested.
            </p>
          </div>
          <CsvAction path="/api/buyer/orders/export.csv" filename="mirex-buyer-orders.csv" label="Export CSV" testId="buyer-export-csv" />
        </div>

        {error ? (
          <div className="error-banner mt-4" role="alert">
            <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <span>{error}</span>
            <button type="button" className="link-button ml-auto text-xs" onClick={() => void load()}>
              Retry
            </button>
          </div>
        ) : null}

        <div className="mt-4">
          {loading && !summary ? (
            <div className="hairline-card grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="space-y-2 px-4 py-4">
                  <div className="skeleton w-1/2" />
                  <div className="skeleton h-6 w-2/3" />
                </div>
              ))}
            </div>
          ) : (
            <MetricStrip
              items={[
                { label: "Total paid", value: formatPaise(summary?.total_paid_paise || 0), sub: `${summary?.order_count || 0} order${summary?.order_count === 1 ? "" : "s"}`, testId: "metric-total-paid" },
                { label: "Pending refund", value: formatPaise(summary?.pending_refund_paise || 0), tone: "pending", sub: "Awaiting verification / payout", testId: "metric-pending-refund" },
                { label: "Received", value: formatPaise(summary?.received_paise || 0), tone: "paid", sub: "Refunds marked PAID", testId: "metric-received" },
                { label: "Return window", value: "Day 30–35", sub: "No-return proof required", tone: "default" },
              ]}
            />
          )}
        </div>

        <div className="mt-4">
          <LedgerTable
            columns={columns}
            rows={data?.orders || []}
            rowKey={(o) => o.id}
            loading={loading}
            error={null}
            onRowClick={(o) => router.push(`/orders/${o.id}`)}
            searchPlaceholder="Search order ID, campaign, mediator…"
            searchText={(o) =>
              [o.marketplace_order_id, o.normalized_order_id, o.campaign_title, o.mediator_name, o.status, o.reviewer_name, o.payout_ref].filter(Boolean).join(" ")
            }
            emptyTitle="No orders yet"
            emptyHint="Join a mediator workspace and request a slot from the deal catalog to see your first order here."
            initialSort={{ key: "order", dir: "desc" }}
            ariaLabel="Buyer order ledger"
          />
        </div>
      </main>
    </div>
  );
}
