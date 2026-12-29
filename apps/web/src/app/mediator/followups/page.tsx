"use client";

import { useCallback, useState } from "react";
import { AlertCircle, Check, Copy, MessageCircle } from "lucide-react";
import type { FollowupItem } from "@contracts/types";
import { mediatorApi } from "@/lib/api";
import { formatDate, formatPaise } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import StatusPill from "@/components/ui/StatusPill";

const BUCKETS: Array<{ key: string; label: string }> = [
  { key: "all", label: "All due" },
  { key: "due_today", label: "Due today" },
  { key: "overdue", label: "Overdue" },
  { key: "missing_proof", label: "Missing proof" },
  { key: "missing_upi", label: "Missing UPI" },
];

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy path
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export default function MediatorFollowupsPage() {
  const [bucket, setBucket] = useState("all");
  const { data, loading, error, reload } = useAsync(() => mediatorApi.followups(bucket), [bucket]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const copy = useCallback(async (item: FollowupItem) => {
    setCopyError(null);
    const ok = await copyText(item.message_template);
    if (ok) {
      setCopiedId(item.order_id);
      window.setTimeout(() => setCopiedId((cur) => (cur === item.order_id ? null : cur)), 1800);
    } else {
      setCopyError("Could not copy automatically. Select the message text and copy manually.");
    }
  }, []);

  const columns: LedgerColumn<FollowupItem>[] = [
    {
      key: "buyer",
      header: "Buyer / WhatsApp",
      sortValue: (f) => f.buyer_display_name || "",
      render: (f) => (
        <div>
          <div className="text-[13px] font-medium">{f.buyer_display_name || "Buyer"}</div>
          <div className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{f.whatsapp_number || f.buyer_phone}</div>
        </div>
      ),
    },
    {
      key: "order",
      header: "Order / campaign",
      sortValue: (f) => f.marketplace_order_id || "",
      render: (f) => (
        <div>
          <div className="font-mono text-[13px] font-medium tabular-nums">{f.marketplace_order_id || "—"}</div>
          <div className="max-w-[220px] truncate text-2xs text-[var(--ink-muted)]">
            {f.campaign_title} · {f.seller_name}
          </div>
        </div>
      ),
    },
    { key: "status", header: "Status", sortValue: (f) => f.status, render: (f) => <StatusPill status={f.status} /> },
    {
      key: "refund",
      header: "Refund",
      align: "right",
      sortValue: (f) => f.expected_refund_paise,
      render: (f) => <span className="font-mono text-[13px] tabular-nums text-[var(--status-paid)]">{formatPaise(f.expected_refund_paise)}</span>,
    },
    {
      key: "due",
      header: "Return due",
      sortValue: (f) => f.return_due_at,
      render: (f) => (
        <div>
          <div className="font-mono text-xs tabular-nums text-[var(--ink)]">{formatDate(f.return_due_at)}</div>
          <div className="text-2xs" style={{ color: f.days_overdue > 0 ? "var(--status-danger)" : "var(--status-pending)" }}>
            {f.days_overdue > 0 ? `${f.days_overdue} day${f.days_overdue === 1 ? "" : "s"} overdue` : "Due today"}
          </div>
        </div>
      ),
    },
    {
      key: "missing",
      header: "Missing",
      render: (f) => (
        <div className="flex flex-wrap gap-1">
          {f.missing_upi ? (
            <span className="rounded border border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] px-1.5 py-0.5 text-2xs text-[var(--status-pending)]">UPI ID</span>
          ) : null}
          {f.missing_final_proof ? (
            <span className="rounded border border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] px-1.5 py-0.5 text-2xs text-[var(--status-pending)]">Final proof</span>
          ) : null}
        </div>
      ),
    },
    {
      key: "message",
      header: "Message template",
      render: (f) => (
        <span className="block max-w-[260px] truncate text-xs text-[var(--ink-muted)]" title={f.message_template}>
          {f.message_template}
        </span>
      ),
    },
    {
      key: "action",
      header: "Action",
      align: "right",
      render: (f) => (
        <div className="flex items-center justify-end gap-1.5">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => void copy(f)} aria-label={`Copy message for ${f.marketplace_order_id || f.order_id}`} data-testid="copy-message-button">
            {copiedId === f.order_id ? <Check size={12} strokeWidth={1.5} className="text-[var(--status-paid)]" /> : <Copy size={12} strokeWidth={1.5} />}
            {copiedId === f.order_id ? "Copied" : "Copy"}
          </button>
          {f.wa_url ? (
            <a href={f.wa_url} target="_blank" rel="noreferrer" className="btn btn-sm btn-primary" data-testid="wa-link">
              <MessageCircle size={12} strokeWidth={1.5} /> WhatsApp
            </a>
          ) : (
            <span className="text-2xs text-[var(--ink-muted)]" title="Add a valid WhatsApp number on the order">
              No number
            </span>
          )}
        </div>
      ),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Due-Today follow-up queue</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
            Orders whose return window has ended and still need a UPI ID or Day-35 no-return proof. Opens a pre-filled WhatsApp message; never exposes private notes.
          </p>
        </div>
        <div className="text-right">
          <div className="eyebrow">As of</div>
          <div className="font-mono text-sm tabular-nums">{data?.today ? formatDate(data.today) : "—"}</div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Follow-up filter">
        {BUCKETS.map((b) => (
          <button
            key={b.key}
            type="button"
            className={`btn btn-sm ${bucket === b.key ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setBucket(b.key)}
            aria-pressed={bucket === b.key}
            data-testid={`followup-bucket-${b.key}`}
          >
            {b.label}
          </button>
        ))}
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
      {copyError ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{copyError}</span>
        </div>
      ) : null}

      <div className="mt-4">
        <LedgerTable
          columns={columns}
          rows={data?.followups || []}
          rowKey={(f) => f.order_id}
          loading={loading}
          error={null}
          searchPlaceholder="Search buyer, order, campaign, UPI…"
          searchText={(f) => [f.buyer_display_name, f.buyer_phone, f.whatsapp_number, f.marketplace_order_id, f.campaign_title, f.seller_name, f.upi_id].filter(Boolean).join(" ")}
          emptyTitle={bucket === "all" ? "No follow-ups due" : "Nothing in this bucket"}
          emptyHint="Orders appear once return_due_at is today or earlier and either the final no-return proof or UPI ID is missing."
          skeletonRows={5}
          ariaLabel="Follow-up queue"
          toolbar={<span className="font-mono text-xs tabular-nums text-[var(--ink-muted)]">{data?.count ?? 0} due</span>}
        />
      </div>
    </div>
  );
}
