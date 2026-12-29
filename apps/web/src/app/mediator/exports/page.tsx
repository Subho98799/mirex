"use client";

import { useMemo, useState } from "react";
import { AlertCircle, Filter, ShieldAlert } from "lucide-react";
import type { Order } from "@contracts/types";
import { mediatorApi } from "@/lib/api";
import { formatDate, formatPaise, ORDER_STATUS_LABELS, PLATFORM_LABELS } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import { useMediator } from "@/components/MediatorContext";
import CsvAction from "@/components/ui/CsvAction";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import StatusPill from "@/components/ui/StatusPill";

const STATUSES = ["REQUESTED", "SLOT_APPROVED", "ORDER_SUBMITTED", "REVIEW_SUBMITTED", "RETURN_WINDOW_PENDING", "FINAL_PROOF_SUBMITTED", "SELLER_APPROVED", "PAID", "APPEAL_OPEN", "REJECTED", "CANCELLED"];

type SellerOrder = Order & { pending_proof_count?: number };

export default function MediatorExportsPage() {
  const { summary } = useMediator();
  const lockState = summary?.lock_state || "none";
  const exportsBlocked = lockState === "soft_locked" || lockState === "hard_locked";

  const { data, loading, error, reload } = useAsync(
    () =>
      Promise.all([mediatorApi.sellers(), mediatorApi.campaigns(), mediatorApi.orders({ limit: "500" })]).then(([s, c, o]) => ({
        sellers: s.sellers,
        campaigns: c.campaigns,
        orders: o.orders as SellerOrder[],
      })),
    [],
  );

  const [sellerId, setSellerId] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [status, setStatus] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const filtered = useMemo(() => {
    return (data?.orders || []).filter((o) => {
      if (sellerId && o.seller_id !== sellerId) return false;
      if (campaignId && o.campaign_id !== campaignId) return false;
      if (status && o.status !== status) return false;
      if (dateFrom && (!o.ordered_at || o.ordered_at < dateFrom)) return false;
      if (dateTo && (!o.ordered_at || o.ordered_at > dateTo)) return false;
      return true;
    });
  }, [data, sellerId, campaignId, status, dateFrom, dateTo]);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (sellerId) p.set("seller_id", sellerId);
    if (campaignId) p.set("campaign_id", campaignId);
    if (status) p.set("status", status);
    if (dateFrom) p.set("date_from", dateFrom);
    if (dateTo) p.set("date_to", dateTo);
    return p.toString();
  }, [sellerId, campaignId, status, dateFrom, dateTo]);

  const clear = () => {
    setSellerId("");
    setCampaignId("");
    setStatus("");
    setDateFrom("");
    setDateTo("");
  };

  const columns: LedgerColumn<SellerOrder>[] = [
    {
      key: "order",
      header: "Order",
      sortValue: (o) => o.marketplace_order_id || "",
      render: (o) => (
        <div>
          <div className="font-mono text-[13px] font-medium tabular-nums">{o.marketplace_order_id || "—"}</div>
          <div className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{o.normalized_order_id || "unsubmitted"}</div>
        </div>
      ),
    },
    { key: "seller", header: "Seller", sortValue: (o) => o.seller_name || "", render: (o) => <span className="text-xs text-[var(--ink-secondary)]">{o.seller_name}</span> },
    {
      key: "campaign",
      header: "Campaign",
      sortValue: (o) => o.campaign_title || "",
      render: (o) => (
        <div>
          <div className="max-w-[220px] truncate text-[13px]">{o.campaign_title}</div>
          <div className="text-2xs text-[var(--ink-muted)]">{PLATFORM_LABELS[o.platform || ""] || o.platform}</div>
        </div>
      ),
    },
    {
      key: "buyer",
      header: "Buyer",
      sortValue: (o) => o.buyer_name || "",
      render: (o) => (
        <div>
          <div className="text-[13px]">{o.buyer_name || "Buyer"}</div>
          <div className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{o.buyer_phone}</div>
        </div>
      ),
    },
    { key: "status", header: "Status", sortValue: (o) => o.status, render: (o) => <StatusPill status={o.status} /> },
    {
      key: "refund",
      header: "Refund",
      align: "right",
      sortValue: (o) => o.expected_refund_paise,
      render: (o) => <span className="font-mono text-[13px] tabular-nums">{formatPaise(o.expected_refund_paise)}</span>,
    },
    {
      key: "ordered",
      header: "Ordered",
      sortValue: (o) => o.ordered_at || "",
      render: (o) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDate(o.ordered_at)}</span>,
    },
    {
      key: "paid",
      header: "Payout",
      sortValue: (o) => o.paid_at || "",
      render: (o) =>
        o.paid_at ? (
          <div>
            <div className="font-mono text-xs tabular-nums text-[var(--status-paid)]">{formatDate(o.paid_at)}</div>
            <div className="max-w-[140px] truncate font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{o.payout_ref || o.payout_method || ""}</div>
          </div>
        ) : (
          <span className="text-2xs text-[var(--ink-muted)]">{ORDER_STATUS_LABELS[o.status] || o.status}</span>
        ),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Seller CSV exports</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
            Export your workspace orders scoped to this mediator. Every cell is neutralized against spreadsheet formula injection and downloads are blocked while billing-locked.
          </p>
        </div>
        <CsvAction
          path={`/api/mediator/exports/seller.csv${qs ? `?${qs}` : ""}`}
          filename="mirex-seller-export.csv"
          label={exportsBlocked ? "Exports locked" : "Download CSV"}
          disabled={exportsBlocked}
          testId="export-download"
        />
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
      {exportsBlocked ? (
        <div className="error-banner mt-4" role="status">
          <ShieldAlert size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>Bulk seller exports are blocked while the workspace is {lockState === "soft_locked" ? "soft-locked" : "hard-locked"}. Existing receipts and order history remain visible.</span>
        </div>
      ) : null}

      <div className="hairline-card mt-4 p-4">
        <div className="flex items-center gap-2">
          <Filter size={14} strokeWidth={1.5} className="text-[var(--ink-secondary)]" />
          <span className="eyebrow">Export filters</span>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label htmlFor="ex-seller" className="eyebrow mb-1.5 block">
              Seller
            </label>
            <select id="ex-seller" data-testid="export-seller" value={sellerId} onChange={(e) => setSellerId(e.target.value)} className="w-full">
              <option value="">All sellers</option>
              {(data?.sellers || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ex-campaign" className="eyebrow mb-1.5 block">
              Campaign
            </label>
            <select id="ex-campaign" data-testid="export-campaign" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} className="w-full">
              <option value="">All campaigns</option>
              {(data?.campaigns || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ex-status" className="eyebrow mb-1.5 block">
              Status
            </label>
            <select id="ex-status" data-testid="export-status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-full">
              <option value="">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {ORDER_STATUS_LABELS[s] || s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ex-from" className="eyebrow mb-1.5 block">
              Ordered from
            </label>
            <input id="ex-from" data-testid="export-date-from" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full font-mono tabular-nums" />
          </div>
          <div>
            <label htmlFor="ex-to" className="eyebrow mb-1.5 block">
              Ordered to
            </label>
            <input id="ex-to" data-testid="export-date-to" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full font-mono tabular-nums" />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-[var(--ink-muted)]">
            Previewing <span className="font-mono tabular-nums text-[var(--ink)]">{filtered.length}</span> of {data?.orders.length || 0} orders. Date range applies to the ordered date.
          </span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={clear}>
            Clear filters
          </button>
        </div>
      </div>

      <div className="mt-4">
        <LedgerTable
          columns={columns}
          rows={filtered}
          rowKey={(o) => o.id}
          loading={loading}
          error={null}
          searchPlaceholder="Search order, buyer, seller, campaign…"
          searchText={(o) => [o.marketplace_order_id, o.normalized_order_id, o.buyer_name, o.buyer_phone, o.seller_name, o.campaign_title, o.status, o.payout_ref].filter(Boolean).join(" ")}
          emptyTitle="No orders match these filters"
          emptyHint="Adjust or clear the filters above, or import a payout sheet to mark orders PAID."
          initialSort={{ key: "ordered", dir: "desc" }}
          ariaLabel="Seller export preview"
        />
      </div>
    </div>
  );
}
