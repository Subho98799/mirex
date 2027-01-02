"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, Copy, FileSpreadsheet, ListChecks, Megaphone, MessageCircle, ReceiptText } from "lucide-react";
import { mediatorApi } from "@/lib/api";
import { formatDate, formatPaise, PLATFORM_LABELS, REVIEW_TYPE_LABELS } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import { useMediator } from "@/components/MediatorContext";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import MetricStrip from "@/components/ui/MetricStrip";
import StatusPill from "@/components/ui/StatusPill";
import type { MediatorSlotRequest } from "@contracts/types";

export default function MediatorOverviewPage() {
  const { summary, refresh, me } = useMediator();
  const [inviteCopied, setInviteCopied] = useState(false);
  const { data, loading, error, reload } = useAsync(
    () =>
      Promise.all([mediatorApi.campaigns(), mediatorApi.slotRequests("pending"), mediatorApi.queue(100), mediatorApi.followups("all")]).then(
        ([campaigns, slots, queue, followups]) => ({
          campaigns: campaigns.campaigns,
          slots: slots.slot_requests,
          queue: queue.queue,
          followups: followups.followups,
        }),
      ),
    [],
  );

  const reloadAll = useCallback(() => {
    reload();
    void refresh();
  }, [reload, refresh]);

  const activeCampaigns = data?.campaigns.filter((c) => c.is_active).length || 0;
  const pendingProofs = data?.queue.reduce((acc, q) => acc + (q.pending_proof_count || 0), 0) || 0;
  const openAppeals = data?.queue.reduce((acc, q) => acc + q.appeals.filter((a) => a.status === "open" || a.status === "under_review").length, 0) || 0;

  const inviteCode = me?.mediator?.invite_code || "";
  const copyInvite = async () => {
    if (!inviteCode) return;
    const link = `${window.location.origin}/join/${encodeURIComponent(inviteCode)}`;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(link);
      } else {
        const el = document.createElement("textarea");
        el.value = link;
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setInviteCopied(true);
      window.setTimeout(() => setInviteCopied(false), 1800);
    } catch {
      // Clipboard can be blocked by browser permissions; the code stays visible to copy manually.
    }
  };

  const slotColumns: LedgerColumn<MediatorSlotRequest>[] = [
    {
      key: "buyer",
      header: "Buyer",
      render: (s) => (
        <div>
          <div className="text-[13px] font-medium">{s.buyer_name || "Buyer"}</div>
          <div className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{s.buyer_phone}</div>
        </div>
      ),
    },
    {
      key: "campaign",
      header: "Campaign",
      render: (s) => (
        <div>
          <div className="max-w-[240px] truncate text-[13px]">{s.campaign_title}</div>
          <div className="text-2xs text-[var(--ink-muted)]">
            {PLATFORM_LABELS[s.platform] || s.platform} · {s.remaining_slots} slots left
          </div>
        </div>
      ),
    },
    { key: "reviewer", header: "Reviewer", render: (s) => <span className="text-xs text-[var(--ink-secondary)]">{s.reviewer_name || "—"}</span> },
    { key: "created", header: "Requested", render: (s) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDate(s.created_at)}</span> },
    { key: "status", header: "Status", render: (s) => <StatusPill status={s.status} /> },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Workspace overview</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
            Live deal throughput, verification load, and unbilled usage for {summary?.mediator_name || "your workspace"}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/mediator/queue" className="btn btn-sm">
            <ListChecks size={13} strokeWidth={1.5} /> Verification queue
          </Link>
          <Link href="/mediator/import" className="btn btn-sm btn-primary">
            <FileSpreadsheet size={13} strokeWidth={1.5} /> Import payout sheet
          </Link>
        </div>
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
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="space-y-2 px-4 py-4">
              <div className="skeleton w-1/2" />
              <div className="skeleton h-6 w-2/3" />
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-4">
          <MetricStrip
            items={[
              { label: "Unbilled completed deals", value: summary ? summary.unbilled_completed_deals : "—", tone: "accent", sub: summary ? `Est. ${formatPaise(summary.estimated_unbilled_paise)}` : "Restricted", testId: "overview-unbilled" },
              { label: "Pending slot approvals", value: data?.slots.length ?? "—", tone: (data?.slots.length || 0) > 0 ? "pending" : "default", sub: "Awaiting decision" },
              { label: "Proofs to verify", value: loading ? "…" : pendingProofs, tone: pendingProofs > 0 ? "pending" : "default", sub: `${openAppeals} open appeal${openAppeals === 1 ? "" : "s"}` },
              { label: "Due follow-ups", value: loading ? "…" : data?.followups.length ?? 0, tone: (data?.followups.length || 0) > 0 ? "danger" : "default", sub: "Return window ended" },
              { label: "Active campaigns", value: loading ? "…" : activeCampaigns, sub: `${data?.campaigns.length || 0} total` },
              { label: "Rate per verified deal", value: summary ? formatPaise(summary.rate_paise_per_deal) : "—", sub: summary ? `${summary.grace_days}-day grace window` : "" },
            ]}
          />
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="section-heading">Pending slot requests</h2>
            <Link href="/mediator/campaigns" className="inline-flex items-center gap-1 text-xs">
              Manage campaigns <ArrowRight size={12} strokeWidth={1.5} />
            </Link>
          </div>
          <LedgerTable
            columns={slotColumns}
            rows={data?.slots || []}
            rowKey={(s) => s.id}
            loading={loading}
            error={null}
            searchable
            searchPlaceholder="Search buyer, phone, campaign…"
            searchText={(s) => [s.buyer_name, s.buyer_phone, s.campaign_title, s.reviewer_name].filter(Boolean).join(" ")}
            emptyTitle="No pending slot requests"
            emptyHint="New buyer requests appear here for approval; approving atomically reserves a campaign slot."
            skeletonRows={4}
            ariaLabel="Pending slot requests"
          />
        </div>

        <div className="space-y-4">
          <div className="hairline-card p-4" data-testid="workspace-details">
            <h2 className="section-heading">Workspace & invite</h2>
            <div className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <span className="text-[var(--ink-muted)]">Workspace</span>
                <span className="text-right font-medium">{summary?.mediator_name || me?.display_name || "—"}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--ink-muted)]">Your email</span>
                <span className="truncate text-right font-mono" data-testid="workspace-email">{me?.email || "—"}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--ink-muted)]">Role</span>
                <span className="text-right">{me?.user_role || "—"}</span>
              </div>
            </div>
            <div className="mt-3 rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="eyebrow">Buyer invite code</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void copyInvite()}
                  disabled={!inviteCode}
                  data-testid="copy-invite-code"
                >
                  <Copy size={11} strokeWidth={2} />
                  {inviteCopied ? "Copied" : "Copy link"}
                </button>
              </div>
              <div className="mt-1 font-mono text-xl font-bold uppercase tracking-[0.08em] tabular-nums" data-testid="workspace-invite-code">
                {inviteCode || "—"}
              </div>
              {inviteCode ? (
                <div className="mt-1 break-all font-mono text-2xs text-[var(--ink-muted)]">/join/{inviteCode}</div>
              ) : null}
              <p className="mt-2 text-2xs text-[var(--ink-muted)]">Share this code or link with buyers so they can join your workspace.</p>
            </div>
          </div>

          <div className="hairline-card p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="section-heading">Billing snapshot</h2>
              <ReceiptText size={15} strokeWidth={1.5} className="text-[var(--ink-muted)]" />
            </div>
            {summary ? (
              <div className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--ink-muted)]">Unbilled deals</span>
                  <span className="font-mono tabular-nums text-[var(--accent)]">{summary.unbilled_completed_deals}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--ink-muted)]">Estimated unbilled</span>
                  <span className="font-mono tabular-nums">{formatPaise(summary.estimated_unbilled_paise)}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--ink-muted)]">Open invoices</span>
                  <span className="font-mono tabular-nums">{summary.open_invoices.length}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--ink-muted)]">Lock state</span>
                  <StatusPill status={summary.lock_state} />
                </div>
                <Link href="/mediator/billing" className="btn btn-sm mt-2 w-full">
                  Open billing ledger
                </Link>
              </div>
            ) : (
              <p className="mt-2 text-xs text-[var(--ink-muted)]">Billing summary is available to owner and payout_ops roles.</p>
            )}
          </div>

          <div className="hairline-card p-4">
            <h2 className="section-heading">Workflow shortcuts</h2>
            <div className="mt-3 grid gap-2">
              {[
                { href: "/mediator/campaigns", label: "Campaigns & slot approvals", icon: Megaphone, color: "#4285f4" },
                { href: "/mediator/submissions", label: "Submissions by campaign & seller", icon: ListChecks, color: "#7c3aed" },
                { href: "/mediator/queue", label: "Proof verification queue", icon: ListChecks, color: "#ea4335" },
                { href: "/mediator/followups", label: "Due-Today WhatsApp follow-ups", icon: MessageCircle, color: "#34a853" },
                { href: "/mediator/import", label: "Sheet-to-portal payout import", icon: FileSpreadsheet, color: "#fbbc05" },
                { href: "/mediator/exports", label: "Seller CSV exports", icon: ArrowRight, color: "#111111" },
              ].map((l) => {
                const Icon = l.icon;
                return (
                  <Link
                    key={l.href}
                    href={l.href}
                    className="group flex items-center justify-between gap-2 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-3 py-2 text-xs font-bold text-[var(--ink)] no-underline shadow-[2px_2px_0_var(--ink)] transition-transform hover:-translate-y-0.5 hover:bg-[var(--canvas-soft)] hover:no-underline"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="flex h-6 w-6 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)]"
                        style={{ background: l.color, color: l.color === "#fbbc05" || l.color === "#34a853" ? "#ffffff" : "#ffffff" }}
                      >
                        <Icon size={12} strokeWidth={2.2} />
                      </span>
                      {l.label}
                    </span>
                    <ArrowRight size={13} strokeWidth={2.2} className="text-[var(--ink-muted)] transition-transform group-hover:translate-x-0.5" />
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
