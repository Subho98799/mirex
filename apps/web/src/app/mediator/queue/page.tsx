"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Copy, Fingerprint, ImageIcon, Loader2, MessageSquareWarning, Search, ShieldAlert, Wallet } from "lucide-react";
import type { DedupFlags } from "@contracts/types";
import { errorMessage, mediatorApi, type QueueItem } from "@/lib/api";
import { formatBytes } from "@/lib/imageCompress";
import { formatDate, formatDateTime, formatPaise, isoDate, shortId, STAGE_LABELS } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import { useMediator } from "@/components/MediatorContext";
import SlideDrawer from "@/components/ui/SlideDrawer";
import StatusPill from "@/components/ui/StatusPill";

function DedupBadges({ dedup }: { dedup?: DedupFlags }) {
  if (!dedup) return null;
  const badges: Array<{ label: string; tone: "danger" | "pending" | "neutral" }> = [];
  if (dedup.duplicate_in_tenant) badges.push({ label: "Duplicate in workspace", tone: "pending" });
  if (dedup.cross_mediator_collision_detected) badges.push({ label: "Cross-mediator hash signal", tone: "danger" });
  if (dedup.match_count_bucket !== "0") badges.push({ label: `Matches ${dedup.match_count_bucket}`, tone: "neutral" });
  if (badges.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {badges.map((b) => (
        <span
          key={b.label}
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-2xs font-medium"
          style={{
            color: b.tone === "danger" ? "var(--status-danger)" : b.tone === "pending" ? "var(--status-pending)" : "var(--ink-secondary)",
            borderColor: b.tone === "danger" ? "var(--status-danger-border)" : b.tone === "pending" ? "var(--status-pending-border)" : "var(--hairline)",
            background: b.tone === "danger" ? "var(--status-danger-bg)" : b.tone === "pending" ? "var(--status-pending-bg)" : "transparent",
          }}
        >
          {b.tone === "danger" ? <Fingerprint size={10} strokeWidth={1.5} /> : b.tone === "pending" ? <Copy size={10} strokeWidth={1.5} /> : null}
          {b.label}
        </span>
      ))}
    </div>
  );
}

function needsAction(q: QueueItem): boolean {
  return (q.pending_proof_count || 0) > 0 || q.appeals.some((a) => a.status === "open" || a.status === "under_review") || q.status === "SELLER_APPROVED";
}

export default function MediatorQueuePage() {
  const { summary, refresh } = useMediator();
  const hardLocked = summary?.lock_state === "hard_locked";
  const { data, loading, error, reload } = useAsync(() => mediatorApi.queue(100), []);
  const queue = useMemo(() => data?.queue || [], [data]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "action">("all");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSuccess, setReviewSuccess] = useState<string | null>(null);
  const [appealNotes, setAppealNotes] = useState<Record<string, string>>({});
  const [resolving, setResolving] = useState<string | null>(null);
  const [appealError, setAppealError] = useState<string | null>(null);

  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [paidAt, setPaidAt] = useState(isoDate());
  const [payoutMethod, setPayoutMethod] = useState("UPI");
  const [payoutRef, setPayoutRef] = useState("");
  const [marking, setMarking] = useState(false);
  const [markPaidError, setMarkPaidError] = useState<string | null>(null);

  const reloadAll = useCallback(async () => {
    reload();
    await refresh();
  }, [reload, refresh]);

  useEffect(() => {
    if (!queue.length) return;
    if (!selectedId || !queue.some((q) => q.id === selectedId)) {
      const firstAction = queue.find(needsAction);
      setSelectedId((firstAction || queue[0]).id);
    }
  }, [queue, selectedId]);

  const selected = queue.find((q) => q.id === selectedId) || null;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return queue.filter((item) => {
      if (filter === "action" && !needsAction(item)) return false;
      if (!q) return true;
      return [item.marketplace_order_id, item.normalized_order_id, item.buyer_name, item.buyer_phone, item.campaign_title, item.reviewer_name, item.status]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [queue, search, filter]);

  const review = async (proofId: string, decision: "approve" | "reject") => {
    if (!selected) return;
    setReviewing(proofId);
    setReviewError(null);
    setReviewSuccess(null);
    try {
      const res = await mediatorApi.reviewProof(proofId, decision, notes[proofId]?.trim() || undefined, selected.version);
      setReviewSuccess(`Proof ${decision === "approve" ? "approved" : "rejected"}. Order is now ${res.order_status.replaceAll("_", " ")}.`);
      setNotes((n) => ({ ...n, [proofId]: "" }));
      await reloadAll();
    } catch (err) {
      setReviewError(errorMessage(err));
    } finally {
      setReviewing(null);
    }
  };

  const resolveAppeal = async (appealId: string, status: "resolved" | "rejected") => {
    if (!selected) return;
    const note = (appealNotes[appealId] || "").trim();
    if (note.length < 2) {
      setAppealError("Add a resolution note before deciding the appeal.");
      return;
    }
    setResolving(appealId);
    setAppealError(null);
    try {
      await mediatorApi.resolveAppeal(appealId, status, note, selected.version);
      setAppealNotes((n) => ({ ...n, [appealId]: "" }));
      await reloadAll();
    } catch (err) {
      setAppealError(errorMessage(err));
    } finally {
      setResolving(null);
    }
  };

  const openMarkPaid = () => {
    setPaidAt(isoDate());
    setPayoutMethod("UPI");
    setPayoutRef("");
    setMarkPaidError(null);
    setMarkPaidOpen(true);
  };

  const markPaid = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setMarking(true);
    setMarkPaidError(null);
    try {
      await mediatorApi.transitionOrder(selected.id, {
        to_status: "PAID",
        paid_at: paidAt,
        payout_method: payoutMethod,
        payout_ref: payoutRef.trim() || undefined,
        expected_version: selected.version,
      });
      setMarkPaidOpen(false);
      await reloadAll();
    } catch (err) {
      setMarkPaidError(errorMessage(err));
    } finally {
      setMarking(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Verification queue</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
            Inspect proof images, approve or reject stages, resolve appeals, and release verified payouts. Collision signals are anonymized and aggregated.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void reloadAll()}>
          Refresh queue
        </button>
      </div>

      {error ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{error}</span>
          <button type="button" className="link-button ml-auto text-xs" onClick={() => void reloadAll()}>
            Retry
          </button>
        </div>
      ) : null}
      {reviewError ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{reviewError}</span>
        </div>
      ) : null}
      {reviewSuccess ? (
        <div className="success-banner mt-4" role="status">
          <CheckCircle2 size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{reviewSuccess}</span>
        </div>
      ) : null}
      {appealError ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{appealError}</span>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
        {/* Left: order list */}
        <div className="hairline-card flex min-h-[420px] flex-col overflow-hidden" data-testid="queue-list">
          <div className="space-y-2 border-b border-[var(--hairline)] p-3">
            <label className="relative flex items-center">
              <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute left-2.5 text-[var(--ink-muted)]" />
              <span className="sr-only">Search queue</span>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search order, buyer, campaign…"
                aria-label="Search queue"
                data-testid="queue-search"
                className="h-8 w-full pl-8 text-[13px]"
              />
            </label>
            <div className="flex gap-1" role="group" aria-label="Queue filter">
              {(
                [
                  ["all", `All (${queue.length})`],
                  ["action", `Needs action (${queue.filter(needsAction).length})`],
                ] as Array<["all" | "action", string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`btn btn-sm ${filter === key ? "btn-primary" : "btn-ghost"}`}
                  onClick={() => setFilter(key)}
                  aria-pressed={filter === key}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto" style={{ maxHeight: "calc(100vh - 230px)" }}>
            {loading && queue.length === 0 ? (
              <div className="space-y-2 p-3">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="space-y-2 rounded border border-[var(--hairline)] p-3">
                    <div className="skeleton w-1/2" />
                    <div className="skeleton w-3/4" />
                  </div>
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-[var(--ink-muted)]">No orders match this view.</div>
            ) : (
              filtered.map((item) => {
                const active = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    data-testid="queue-item"
                    className="relative block w-full border-b border-[var(--ink)]/10 px-3.5 py-3 text-left transition-colors last:border-b-0 hover:bg-[#fff8e6]"
                    style={{ background: active ? "#e8f1fe" : undefined }}
                    aria-pressed={active}
                  >
                    {active ? <span className="absolute inset-y-2 left-0 w-[4px] rounded-r-full bg-[var(--blue-deep)]" aria-hidden="true" /> : null}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[13px] font-medium tabular-nums text-[var(--ink)]">
                          {item.marketplace_order_id || shortId(item.id, 12)}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                          {item.buyer_name || "Buyer"} · {item.campaign_title}
                        </div>
                      </div>
                      <StatusPill status={item.status} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {item.pending_proof_count > 0 ? (
                        <span className="rounded border border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] px-1.5 py-0.5 font-mono text-2xs tabular-nums text-[var(--status-pending)]">
                          {item.pending_proof_count} pending proof{item.pending_proof_count === 1 ? "" : "s"}
                        </span>
                      ) : null}
                      {item.appeals.some((a) => a.status === "open" || a.status === "under_review") ? (
                        <span className="rounded border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-1.5 py-0.5 text-2xs text-[var(--status-danger)]">Appeal open</span>
                      ) : null}
                      <DedupBadges dedup={item.dedup} />
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: proof inspector */}
        <div className="min-w-0">
          {!selected ? (
            <div className="hairline-card flex min-h-[420px] items-center justify-center p-6 text-center">
              {loading ? (
                <div className="w-full space-y-3">
                  <div className="skeleton h-7 w-1/2" />
                  <div className="skeleton h-24 w-full" />
                  <div className="skeleton h-40 w-full" />
                </div>
              ) : (
                <div className="text-sm text-[var(--ink-muted)]">Select an order from the queue to inspect proofs.</div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="hairline-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="eyebrow">Order inspector · v{selected.version}</div>
                    <h2 className="mt-1 break-all font-mono text-lg font-semibold tracking-tight tabular-nums">{selected.marketplace_order_id || shortId(selected.id, 12)}</h2>
                    <div className="mt-1 text-xs text-[var(--ink-secondary)]">
                      {selected.campaign_title} · {selected.seller_name} · {selected.buyer_name || "Buyer"}{" "}
                      <span className="font-mono tabular-nums text-[var(--ink-muted)]">{selected.buyer_phone}</span>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <StatusPill status={selected.status} />
                    {["SELLER_APPROVED", "APPEAL_OPEN"].includes(selected.status) ? (
                      <button type="button" className="btn btn-sm btn-primary" onClick={openMarkPaid} disabled={hardLocked} data-testid="mark-paid-button">
                        <Wallet size={13} strokeWidth={1.5} /> Mark paid
                      </button>
                    ) : null}
                  </div>
                </div>
                <div className="mt-3">
                  <DedupBadges dedup={selected.dedup} />
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-1.5 border-t border-[var(--hairline)] pt-3 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-[var(--ink-muted)]">Expected refund</dt>
                    <dd className="font-mono tabular-nums text-[var(--ink)]">{formatPaise(selected.expected_refund_paise)}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ink-muted)]">Buyer paid</dt>
                    <dd className="font-mono tabular-nums text-[var(--ink)]">{formatPaise(selected.paid_amount_paise)}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ink-muted)]">Return due</dt>
                    <dd className="font-mono tabular-nums text-[var(--ink)]">{formatDate(selected.return_due_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ink-muted)]">UPI ID</dt>
                    <dd className="truncate font-mono tabular-nums text-[var(--ink)]">{selected.upi_id || "Missing"}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ink-muted)]">WhatsApp</dt>
                    <dd className="font-mono tabular-nums text-[var(--ink)]">{selected.whatsapp_number || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ink-muted)]">Reviewer</dt>
                    <dd className="truncate text-[var(--ink)]">{selected.reviewer_name || "—"}</dd>
                  </div>
                </dl>
                {selected.notes ? (
                  <div className="mt-3 rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--ink-secondary)]">
                    <span className="eyebrow mr-2">Private note</span>
                    {selected.notes}
                  </div>
                ) : null}
              </div>

              <div className="hairline-card overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-4 py-3">
                  <h3 className="section-heading">Proofs</h3>
                  <span className="rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-2 py-0.5 font-mono text-2xs font-semibold tabular-nums text-[var(--ink-secondary)]">{selected.proofs.length} uploaded</span>
                </div>
                {selected.proofs.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs font-medium text-[var(--ink-muted)]">No proofs uploaded for this order yet.</div>
                ) : (
                  <div className="divide-y divide-[var(--ink)]/10">
                    {[...selected.proofs]
                      .sort((a, b) => Number(b.verified_status === "pending") - Number(a.verified_status === "pending"))
                      .map((p) => (
                        <div key={p.id} className="p-4">
                          <div className="flex flex-wrap items-start gap-4">
                            <div className="flex h-28 w-40 shrink-0 items-center justify-center overflow-hidden rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] shadow-[2px_2px_0_var(--ink)]">
                              {p.preview_url ? (
                                <a href={p.preview_url} target="_blank" rel="noreferrer" className="block h-full w-full" aria-label={`Open ${STAGE_LABELS[p.stage] || p.stage} proof`}>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={p.preview_url} alt={`${STAGE_LABELS[p.stage] || p.stage} proof`} className="h-full w-full object-contain" />
                                </a>
                              ) : (
                                <ImageIcon size={20} strokeWidth={1.5} className="text-[var(--ink-muted)]" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-[13px] font-medium">{STAGE_LABELS[p.stage] || p.stage}</div>
                                <StatusPill status={p.verified_status} />
                              </div>
                              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-2xs tabular-nums text-[var(--ink-muted)]">
                                <span>{p.mime_type}</span>
                                <span>{formatBytes(p.size_bytes)}</span>
                                <span title={p.sha256_hex}>sha256 {p.sha256_hex.slice(0, 12)}…</span>
                                <span>{formatDateTime(p.uploaded_at)}</span>
                              </div>
                              {p.reviewer_note ? <div className="mt-1.5 text-xs text-[var(--ink-secondary)]">Note: {p.reviewer_note}</div> : null}
                              {p.verified_status === "pending" ? (
                                <div className="mt-2.5 space-y-2">
                                  <label className="block">
                                    <span className="sr-only">Reviewer note</span>
                                    <input
                                      type="text"
                                      value={notes[p.id] || ""}
                                      onChange={(e) => setNotes((n) => ({ ...n, [p.id]: e.target.value }))}
                                      placeholder="Reviewer note (optional for approve, recommended for reject)"
                                      className="h-8 w-full text-xs"
                                      aria-label="Reviewer note"
                                    />
                                  </label>
                                  <div className="flex flex-wrap gap-2">
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-primary"
                                      onClick={() => void review(p.id, "approve")}
                                      disabled={reviewing === p.id || hardLocked}
                                      data-testid="proof-approve-button"
                                    >
                                      {reviewing === p.id ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> : <CheckCircle2 size={12} strokeWidth={1.5} />}
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-danger"
                                      onClick={() => void review(p.id, "reject")}
                                      disabled={reviewing === p.id || hardLocked}
                                      data-testid="proof-reject-button"
                                    >
                                      Reject
                                    </button>
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              <div className="hairline-card overflow-hidden">
                <div className="flex items-center gap-2 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-4 py-3">
                  <MessageSquareWarning size={15} strokeWidth={2} className="text-[var(--red)]" />
                  <h3 className="section-heading">Appeals</h3>
                </div>
                {selected.appeals.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs font-medium text-[var(--ink-muted)]">No appeals on this order.</div>
                ) : (
                  <div className="divide-y divide-[var(--ink)]/10">
                    {selected.appeals.map((a) => {
                      const open = a.status === "open" || a.status === "under_review";
                      return (
                        <div key={a.id} className="p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <StatusPill status={a.status} />
                            <span className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{formatDateTime(a.created_at)}</span>
                          </div>
                          <p className="mt-2 text-[13px] text-[var(--ink)]">{a.reason}</p>
                          {a.resolution_note ? <p className="mt-1.5 text-xs text-[var(--ink-secondary)]">Resolution: {a.resolution_note}</p> : null}
                          {open ? (
                            <div className="mt-3 space-y-2">
                              <label className="block">
                                <span className="sr-only">Resolution note</span>
                                <textarea
                                  rows={2}
                                  value={appealNotes[a.id] || ""}
                                  onChange={(e) => setAppealNotes((n) => ({ ...n, [a.id]: e.target.value }))}
                                  placeholder="Resolution note (visible to buyer)"
                                  className="w-full resize-y text-xs"
                                  aria-label="Resolution note"
                                />
                              </label>
                              <div className="flex flex-wrap gap-2">
                                <button type="button" className="btn btn-sm btn-primary" disabled={resolving === a.id || hardLocked} onClick={() => void resolveAppeal(a.id, "resolved")} data-testid="appeal-resolve-button">
                                  {resolving === a.id ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> : null}
                                  Resolve in buyer&apos;s favour
                                </button>
                                <button type="button" className="btn btn-sm btn-danger" disabled={resolving === a.id || hardLocked} onClick={() => void resolveAppeal(a.id, "rejected")} data-testid="appeal-reject-button">
                                  Reject appeal
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {hardLocked ? (
                <div className="error-banner" role="status">
                  <ShieldAlert size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                  <span>Workspace is hard-locked. Proof reviews, appeal decisions, and payouts are disabled.</span>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      <SlideDrawer
        open={markPaidOpen}
        onClose={() => setMarkPaidOpen(false)}
        title="Mark order paid"
        subtitle={selected ? `${selected.marketplace_order_id || shortId(selected.id)} · ${selected.buyer_name || "Buyer"}` : undefined}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="btn" onClick={() => setMarkPaidOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="mark-paid-form" className="btn btn-primary" disabled={marking} data-testid="mark-paid-submit">
              {marking ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Wallet size={13} strokeWidth={1.5} />}
              {marking ? "Recording…" : "Confirm payout"}
            </button>
          </div>
        }
      >
        {selected ? (
          <form id="mark-paid-form" onSubmit={markPaid} className="space-y-4">
            {markPaidError ? (
              <div className="error-banner" role="alert">
                <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <span>{markPaidError}</span>
              </div>
            ) : null}
            <div className="hairline-panel rounded p-3 text-xs">
              <div className="flex justify-between py-1">
                <span className="text-[var(--ink-muted)]">Refund to buyer (off-platform)</span>
                <span className="font-mono tabular-nums text-[var(--status-paid)]">{formatPaise(selected.expected_refund_paise)}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-[var(--ink-muted)]">Buyer UPI</span>
                <span className="font-mono tabular-nums">{selected.upi_id || "Not on file"}</span>
              </div>
              <div className="mt-1 border-t border-[var(--hairline)] pt-2 text-[var(--ink-muted)]">
                Confirming moves the order to PAID and inserts an immutable unit-billing ledger entry for this workspace in the same transaction.
              </div>
            </div>
            <div>
              <label htmlFor="mp-date" className="eyebrow mb-1.5 block">
                Paid date
              </label>
              <input id="mp-date" data-testid="mark-paid-date" type="date" required value={paidAt} onChange={(e) => setPaidAt(e.target.value)} className="w-full font-mono tabular-nums" />
            </div>
            <div>
              <label htmlFor="mp-method" className="eyebrow mb-1.5 block">
                Payout method
              </label>
              <select id="mp-method" data-testid="mark-paid-method" value={payoutMethod} onChange={(e) => setPayoutMethod(e.target.value)} className="w-full">
                {["UPI", "NEFT", "IMPS", "OTHER"].map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="mp-ref" className="eyebrow mb-1.5 block">
                Payout reference (UTR / UPI ref)
              </label>
              <input id="mp-ref" data-testid="mark-paid-ref" value={payoutRef} onChange={(e) => setPayoutRef(e.target.value)} placeholder="e.g. UTR-8841209" className="w-full font-mono tabular-nums" />
            </div>
          </form>
        ) : null}
      </SlideDrawer>
    </div>
  );
}
