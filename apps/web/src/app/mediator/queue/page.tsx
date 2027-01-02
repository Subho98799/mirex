"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, ChevronDown, Copy, Fingerprint, ImageIcon, Layers, Loader2, MessageSquareWarning, Search, ShieldAlert, Wallet } from "lucide-react";
import type { DedupFlags, Proof, ProofRequirements, ProofStage } from "@contracts/types";
import { errorMessage, mediatorApi, type QueueItem } from "@/lib/api";
import { formatBytes } from "@/lib/imageCompress";
import { formatDate, formatDateTime, formatPaise, isoDate, shortId, STAGE_LABELS } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import { useMediator } from "@/components/MediatorContext";
import CsvAction from "@/components/ui/CsvAction";
import SlideDrawer from "@/components/ui/SlideDrawer";
import StatusPill from "@/components/ui/StatusPill";

const STAGE_ORDER: ProofStage[] = ["order", "review", "final_no_return", "seller_feedback", "appeal"];
const MAIN_STAGES: ProofStage[] = ["order", "review", "final_no_return", "seller_feedback"];

type QueueBucket = "needs_action" | "live" | "completed" | "all";
type StageStatus = "pending" | "approved" | "rejected" | "missing" | "off" | "locked";

const BUCKET_LABELS: Record<QueueBucket, string> = {
  needs_action: "Needs action",
  live: "Live deals",
  completed: "Completed deals",
  all: "All deals",
};

const BUCKET_EMPTY: Record<QueueBucket, string> = {
  needs_action: "Nothing needs your action right now.",
  live: "No live deals in this workspace.",
  completed: "No completed deals yet.",
  all: "No deals in this workspace yet.",
};

const STAGE_VIEW: Record<ProofStage, { label: string; short: string }> = {
  order: { label: "Order form", short: "Order form" },
  review: { label: "Review & rating", short: "Review" },
  final_no_return: { label: "Day-35 no-return", short: "Day-35" },
  seller_feedback: { label: "Seller feedback", short: "Feedback" },
  appeal: { label: "Appeal proof", short: "Appeal" },
};

const STATUS_CHIP: Record<StageStatus, { label: string; color: string; border: string; bg: string }> = {
  pending: { label: "Waiting for review", color: "var(--status-pending)", border: "var(--status-pending-border)", bg: "var(--status-pending-bg)" },
  approved: { label: "Approved", color: "var(--status-paid)", border: "var(--hairline)", bg: "var(--canvas-soft)" },
  rejected: { label: "Rejected", color: "var(--status-danger)", border: "var(--status-danger-border)", bg: "var(--status-danger-bg)" },
  missing: { label: "Not submitted", color: "var(--ink-muted)", border: "var(--hairline)", bg: "transparent" },
  locked: { label: "After delivery", color: "var(--ink-muted)", border: "var(--hairline)", bg: "transparent" },
  off: { label: "Off", color: "var(--ink-muted)", border: "var(--hairline)", bg: "transparent" },
};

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

function hasOpenAppeal(q: QueueItem): boolean {
  return (q.appeals || []).some((a) => a.status === "open" || a.status === "under_review");
}

function pendingStages(q: QueueItem): ProofStage[] {
  if (q.pending_stages) return q.pending_stages;
  const set = new Set<ProofStage>();
  for (const p of q.proofs || []) {
    if (p.verified_status === "pending") set.add(p.stage);
  }
  if (!hasOpenAppeal(q)) set.delete("appeal");
  return STAGE_ORDER.filter((s) => set.has(s));
}

function needsAction(q: QueueItem): boolean {
  return pendingStages(q).length > 0 || hasOpenAppeal(q) || q.status === "SELLER_APPROVED";
}

function isCompleted(q: QueueItem): boolean {
  return q.status === "PAID";
}

function isLive(q: QueueItem): boolean {
  return !["PAID", "REJECTED", "CANCELLED"].includes(q.status);
}

function matchesBucket(q: QueueItem, bucket: QueueBucket): boolean {
  if (bucket === "all") return true;
  if (bucket === "needs_action") return needsAction(q);
  if (bucket === "live") return isLive(q);
  if (bucket === "completed") return isCompleted(q);
  return true;
}

function stageProofs(q: QueueItem, stage: ProofStage): Proof[] {
  return (q.proofs || [])
    .filter((p) => p.stage === stage)
    .sort((a, b) => (b.uploaded_at || "").localeCompare(a.uploaded_at || ""));
}

function stageStatus(q: QueueItem, stage: ProofStage): StageStatus {
  const req = q.proof_requirements?.[stage as keyof ProofRequirements];
  if (req && req.enabled === false) return "off";
  const proofs = stageProofs(q, stage);
  if (proofs.some((p) => p.verified_status === "pending")) return "pending";
  if (proofs.some((p) => p.verified_status === "approved")) return "approved";
  if (proofs.some((p) => p.verified_status === "rejected")) return "rejected";
  if ((stage === "review" || stage === "seller_feedback" || stage === "final_no_return") && q.is_delivered === false) return "locked";
  return "missing";
}

function StageChip({ status, stage, short = true }: { status: StageStatus; stage: ProofStage; short?: boolean }) {
  const view = STATUS_CHIP[status];
  return (
    <span
      className="rounded border px-1.5 py-0.5 text-2xs font-medium"
      style={{ color: view.color, borderColor: view.border, background: view.bg }}
      title={`${STAGE_VIEW[stage].label}: ${view.label}`}
    >
      {short ? STAGE_VIEW[stage].short : STAGE_VIEW[stage].label}
      {status === "pending" ? " · waiting" : status === "approved" ? " · done" : status === "rejected" ? " · rejected" : status === "missing" ? " · missing" : status === "locked" ? " · locked" : " · off"}
    </span>
  );
}

function ProofPreview({ p }: { p: Proof }) {
  return (
    <a
      href={p.preview_url || undefined}
      target="_blank"
      rel="noreferrer"
      className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)]"
      aria-label={`Open ${STAGE_LABELS[p.stage] || p.stage} proof`}
    >
      {p.preview_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.preview_url} alt={`${STAGE_LABELS[p.stage] || p.stage} proof`} className="h-full w-full object-contain" />
      ) : (
        <ImageIcon size={18} strokeWidth={1.5} className="text-[var(--ink-muted)]" />
      )}
    </a>
  );
}

function exportQuery(campaignId: string, orderId?: string): string {
  const p = new URLSearchParams();
  if (campaignId) p.set("campaign_id", campaignId);
  if (orderId) p.set("order_id", orderId);
  const qs = p.toString();
  return qs ? `?${qs}` : "";
}

export default function MediatorQueuePage() {
  const { summary, refresh } = useMediator();
  const lockState = summary?.lock_state || "none";
  const exportsBlocked = lockState === "soft_locked" || lockState === "hard_locked";
  const hardLocked = lockState === "hard_locked";

  const { data, loading, error, reload } = useAsync(
    () => Promise.all([mediatorApi.queue(100), mediatorApi.campaigns()]).then(([q, c]) => ({ queue: q.queue, campaigns: c.campaigns })),
    [],
  );
  const queue = useMemo(() => data?.queue || [], [data]);
  const campaigns = data?.campaigns || [];

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [campaignFilter, setCampaignFilter] = useState("");
  const [bucket, setBucket] = useState<QueueBucket>("needs_action");
  const [queryApplied, setQueryApplied] = useState(false);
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

  const scoped = useMemo(() => {
    if (!campaignFilter) return queue;
    return queue.filter((q) => q.campaign_id === campaignFilter);
  }, [queue, campaignFilter]);

  const counts = useMemo(() => {
    const result: Record<QueueBucket, number> = { needs_action: 0, live: 0, completed: 0, all: queue.length };
    for (const item of queue) {
      if (needsAction(item)) result.needs_action += 1;
      if (isLive(item)) result.live += 1;
      if (isCompleted(item)) result.completed += 1;
    }
    return result;
  }, [queue]);

  useEffect(() => {
    if (!scoped.length) return;
    if (!selectedId || !scoped.some((q) => q.id === selectedId)) {
      const firstAction = scoped.find(needsAction);
      setSelectedId((firstAction || scoped[0]).id);
    }
  }, [scoped, selectedId]);

  useEffect(() => {
    if (queryApplied || !data) return;
    const params = new URLSearchParams(window.location.search);
    const orderParam = params.get("order");
    const campaignParam = params.get("campaign");
    if (campaignParam && campaigns.some((c) => c.id === campaignParam)) setCampaignFilter(campaignParam);
    if (orderParam || campaignParam) setBucket("all");
    if (orderParam) setSelectedId(orderParam);
    setQueryApplied(true);
  }, [queryApplied, data, campaigns]);

  const selected = scoped.find((q) => q.id === selectedId) || null;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const inBucket = scoped.filter((item) => matchesBucket(item, bucket));
    const searched = !q
      ? inBucket
      : inBucket.filter((item) =>
          [item.marketplace_order_id, item.normalized_order_id, item.buyer_name, item.buyer_phone, item.campaign_title, item.seller_name, item.reviewer_name, item.status]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
            .includes(q),
        );
    // Deals with pending proofs first, then payouts, then the rest.
    return [...searched].sort((a, b) => {
      const pa = pendingStages(a).length;
      const pb = pendingStages(b).length;
      if (pa !== pb) return pb - pa;
      const aa = a.status === "SELLER_APPROVED" ? 0 : 1;
      const ab = b.status === "SELLER_APPROVED" ? 0 : 1;
      return aa - ab;
    });
  }, [scoped, bucket, search]);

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

  const selectedPendingStages = selected ? pendingStages(selected) : [];
  const selectedOpenAppeals = (selected?.appeals || []).filter((a) => a.status === "open" || a.status === "under_review");
  const selectedProofs = selected?.proofs || [];
  const pendingAll = selectedProofs
    .filter((p) => p.verified_status === "pending")
    .sort((a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage));

  const renderProofCard = (p: Proof, compact = false) => {
    if (compact) {
      return (
        <div key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5" data-testid={`proof-card-${p.stage}`}>
          <ProofPreview p={p} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium">{STAGE_LABELS[p.stage] || p.stage}</span>
              <StatusPill status={p.verified_status} />
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-2xs tabular-nums text-[var(--ink-muted)]">
              <span>{formatDateTime(p.uploaded_at)}</span>
              <span>{formatBytes(p.size_bytes)}</span>
            </div>
            {p.review_url ? (
              <a href={p.review_url} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex max-w-full items-center gap-1 break-all text-2xs font-medium text-[var(--accent-secondary)] underline">
                {p.review_url}
              </a>
            ) : null}
            {p.reviewer_note ? <div className="mt-0.5 text-2xs text-[var(--ink-secondary)]">Note: {p.reviewer_note}</div> : null}
          </div>
        </div>
      );
    }
    return (
      <div key={p.id} className="p-4" data-testid={`proof-card-${p.stage}`}>
        <div className="flex flex-wrap items-start gap-4">
          <ProofPreview p={p} />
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
            {p.review_url ? (
              <a href={p.review_url} target="_blank" rel="noreferrer" className="mt-1.5 inline-flex items-center gap-1 break-all text-xs font-medium text-[var(--accent-secondary)] underline">
                {p.review_url}
              </a>
            ) : null}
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
          </div>
        </div>
      </div>
    );
  };

  const stageSection = (stage: ProofStage) => {
    if (!selected) return null;
    const status = stageStatus(selected, stage);
    if (status === "off") return null;
    const proofs = stageProofs(selected, stage);
    const pending = proofs.filter((p) => p.verified_status === "pending");
    const reviewed = proofs.filter((p) => p.verified_status !== "pending");
    const view = STAGE_VIEW[stage];
    const locked = status === "locked";
    return (
      <section key={stage} className="hairline-card overflow-hidden" data-testid={`deal-section-${stage}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-4 py-3">
          <div className="flex items-center gap-2">
            <h3 className="section-heading">{view.label}</h3>
            <StageChip status={status} stage={stage} short={false} />
          </div>
          <span className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">
            {proofs.length} file{proofs.length === 1 ? "" : "s"}
          </span>
        </div>
        {locked ? (
          <div className="px-4 py-4 text-xs font-medium text-[var(--ink-muted)]">
            Buyer can upload this after the order is marked delivered and the review step is reached.
          </div>
        ) : null}
        {stage === "order" ? (
          <div className="border-b border-[var(--ink)]/10 px-4 py-3">
            {selected.marketplace_order_id ? (
              <dl className="grid grid-cols-2 gap-x-5 gap-y-2 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-[var(--ink-muted)]">Marketplace order ID</dt>
                  <dd className="font-mono tabular-nums text-[var(--ink)]">{selected.marketplace_order_id}</dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-muted)]">Paid amount</dt>
                  <dd className="font-mono tabular-nums text-[var(--ink)]">{formatPaise(selected.paid_amount_paise)}</dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-muted)]">Expected refund</dt>
                  <dd className="font-mono tabular-nums text-[var(--ink)]">{formatPaise(selected.expected_refund_paise)}</dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-muted)]">Ordered</dt>
                  <dd className="font-mono tabular-nums text-[var(--ink)]">{formatDate(selected.ordered_at)}</dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-muted)]">Delivered</dt>
                  <dd className="font-mono tabular-nums text-[var(--ink)]">{selected.delivered_at ? formatDate(selected.delivered_at) : "Not yet"}</dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-muted)]">Reviewer</dt>
                  <dd className="truncate text-[var(--ink)]">{selected.reviewer_name || "—"}</dd>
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
                  <dt className="text-[var(--ink-muted)]">Return due</dt>
                  <dd className="font-mono tabular-nums text-[var(--ink)]">{formatDate(selected.return_due_at)}</dd>
                </div>
                {(selected.custom_fields || []).length > 0 ? (
                  <div className="col-span-full mt-1 border-t border-[var(--hairline)] pt-2">
                    <dt className="eyebrow mb-1.5">Deal fields</dt>
                    <dd className="grid gap-x-5 gap-y-1 sm:grid-cols-3">
                      {(selected.custom_fields || []).map((f) => (
                        <span key={f.key} className="truncate text-[var(--ink-secondary)]">
                          {f.label}: <span className="text-[var(--ink)]">{selected.custom_field_values?.[f.key] || "—"}</span>
                        </span>
                      ))}
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : (
              <div className="text-xs font-medium text-[var(--ink-muted)]">Buyer has not submitted the order form yet.</div>
            )}
          </div>
        ) : null}
        {pending.length === 0 && reviewed.length === 0 ? (
          <div className="px-4 py-4 text-xs font-medium text-[var(--ink-muted)]">
            {locked ? "" : stage === "order" ? "No order screenshot uploaded yet." : "No file submitted for this stage yet."}
          </div>
        ) : null}
        {pending.length > 0 ? <div className="divide-y divide-[var(--ink)]/10">{pending.map((p) => renderProofCard(p))}</div> : null}
        {reviewed.length > 0 ? (
          <details className="border-t border-[var(--ink)]/10" data-testid={`proof-history-${stage}`}>
            <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--ink-secondary)] [&::-webkit-details-marker]:hidden">
              <ChevronDown size={13} strokeWidth={2} />
              Reviewed history ({reviewed.length})
            </summary>
            <div className="divide-y divide-[var(--ink)]/10 border-t border-[var(--ink)]/10">{reviewed.map((p) => renderProofCard(p, true))}</div>
          </details>
        ) : null}
      </section>
    );
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Deal verification</h1>
          <p className="mt-1 max-w-2xl text-[13px] text-[var(--ink-secondary)]">
            Open a deal to see its order form, review and rating, and refund status in one place. Export the order-form sheet or the completed review sheet as CSV to send to the seller.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/mediator/submissions" className="btn btn-sm">
            <Layers size={13} strokeWidth={1.5} /> Browse by campaign & seller
          </Link>
          <button type="button" className="btn btn-sm" onClick={() => void reloadAll()}>
            Refresh
          </button>
        </div>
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
      {exportsBlocked ? (
        <div className="error-banner mt-4" role="status">
          <ShieldAlert size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>CSV exports are locked while the workspace is {lockState === "soft_locked" ? "soft-locked" : "hard-locked"}.</span>
        </div>
      ) : null}

      {/* Deal counters */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Live deals", value: counts.live, testId: "queue-stat-live" },
          { label: "Needs action", value: counts.needs_action, testId: "queue-stat-needs-action" },
          { label: "Completed deals", value: counts.completed, testId: "queue-stat-completed" },
          { label: "All deals", value: counts.all, testId: "queue-stat-all" },
        ].map((s) => (
          <div key={s.testId} className="hairline-card px-3.5 py-3" data-testid={s.testId}>
            <div className="eyebrow">{s.label}</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[var(--ink)]">{s.value}</div>
          </div>
        ))}
      </div>

      {/* Work buckets + export actions */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Deal buckets">
          {(Object.keys(BUCKET_LABELS) as QueueBucket[]).map((key) => {
            const active = bucket === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`queue-tab-${key}`}
                onClick={() => setBucket(key)}
                className={`inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-[var(--ink)] px-3 py-1 text-xs font-semibold transition-colors ${
                  active ? "bg-[var(--ink)] text-[var(--canvas)]" : "bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--canvas-soft)]"
                }`}
              >
                {BUCKET_LABELS[key]}
                <span
                  className={`rounded-full px-1.5 font-mono text-2xs tabular-nums ${
                    active ? "bg-[var(--canvas)]/20 text-[var(--canvas)]" : "bg-[var(--canvas-soft)] text-[var(--ink-secondary)]"
                  }`}
                >
                  {counts[key]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CsvAction
            path={`/api/mediator/exports/order-forms.csv${exportQuery(campaignFilter)}`}
            filename="mirex-order-forms.csv"
            label="Export order forms (CSV)"
            disabled={exportsBlocked}
            testId="export-order-forms"
          />
          <CsvAction
            path={`/api/mediator/exports/reviews.csv${exportQuery(campaignFilter)}`}
            filename="mirex-reviews.csv"
            label="Export reviews & ratings (CSV)"
            disabled={exportsBlocked}
            testId="export-reviews"
          />
        </div>
      </div>

      <div className="mt-3 grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
        {/* Left: deal list */}
        <div className="hairline-card flex min-h-[420px] flex-col overflow-hidden" data-testid="queue-list">
          <div className="space-y-2 border-b border-[var(--hairline)] p-3">
            <label className="relative flex items-center">
              <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute left-2.5 text-[var(--ink-muted)]" />
              <span className="sr-only">Search deals</span>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search order, buyer, seller, campaign…"
                aria-label="Search deals"
                data-testid="queue-search"
                className="h-8 w-full pl-8 text-[13px]"
              />
            </label>
            <select
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
              aria-label="Filter by campaign"
              data-testid="queue-campaign-filter"
              className="h-8 w-full text-xs"
            >
              <option value="">All campaigns</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
            <div className="text-2xs text-[var(--ink-muted)]" data-testid="queue-result-count">
              {filtered.length} deal{filtered.length === 1 ? "" : "s"} in {BUCKET_LABELS[bucket]}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto" style={{ maxHeight: "calc(100vh - 380px)" }}>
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
              <div className="px-4 py-10 text-center text-sm text-[var(--ink-muted)]" data-testid="queue-empty">
                {search.trim() ? "No deals match this search in this view." : BUCKET_EMPTY[bucket]}
              </div>
            ) : (
              filtered.map((item) => {
                const active = item.id === selectedId;
                const refPaid = Boolean(item.paid_at) || item.status === "PAID";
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
                      {MAIN_STAGES.map((stage) => {
                        const st = stageStatus(item, stage);
                        if (st === "off") return null;
                        return <StageChip key={stage} status={st} stage={stage} />;
                      })}
                      <span
                        className="rounded border px-1.5 py-0.5 text-2xs font-medium"
                        style={{
                          color: refPaid ? "var(--status-paid)" : "var(--ink-secondary)",
                          borderColor: "var(--hairline)",
                          background: "var(--canvas-soft)",
                        }}
                      >
                        Refund {refPaid ? "paid" : "pending"}
                      </span>
                      {hasOpenAppeal(item) ? (
                        <span className="rounded border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-1.5 py-0.5 text-2xs font-medium text-[var(--status-danger)]">
                          Appeal open
                        </span>
                      ) : null}
                      {item.status === "SELLER_APPROVED" ? (
                        <span className="rounded border border-[var(--hairline)] bg-[var(--canvas-soft)] px-1.5 py-0.5 text-2xs font-medium text-[var(--ink-secondary)]">
                          Ready to pay
                        </span>
                      ) : null}
                      <DedupBadges dedup={item.dedup} />
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: deal audit */}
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
                <div className="text-sm text-[var(--ink-muted)]">Select a deal from the list to open its audit.</div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="hairline-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="eyebrow">Deal audit · v{selected.version}</div>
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
                {selectedPendingStages.length > 0 || selectedOpenAppeals.length > 0 ? (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--hairline)] pt-3 text-xs">
                    <span className="eyebrow mr-1">Waiting on you</span>
                    {selectedPendingStages.map((stage) => (
                      <span
                        key={stage}
                        className="rounded border border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] px-1.5 py-0.5 text-2xs font-medium text-[var(--status-pending)]"
                      >
                        {STAGE_VIEW[stage]?.label || STAGE_LABELS[stage] || stage}
                      </span>
                    ))}
                    {selectedOpenAppeals.length > 0 ? (
                      <span className="rounded border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-1.5 py-0.5 text-2xs font-medium text-[var(--status-danger)]">
                        Appeal{selectedOpenAppeals.length === 1 ? "" : "s"} open
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <div className="mt-3 border-t border-[var(--hairline)] pt-3 text-xs text-[var(--ink-muted)]">No action needed from you on this deal.</div>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--hairline)] pt-3">
                  <span className="eyebrow mr-1">Send to seller</span>
                  <CsvAction
                    path={`/api/mediator/exports/order-forms.csv${exportQuery("", selected.id)}`}
                    filename="mirex-order-form.csv"
                    label="Order form CSV"
                    disabled={exportsBlocked}
                    testId="deal-export-order-form"
                  />
                  <CsvAction
                    path={`/api/mediator/exports/reviews.csv${exportQuery("", selected.id)}`}
                    filename="mirex-review.csv"
                    label="Review & rating CSV"
                    disabled={exportsBlocked}
                    testId="deal-export-reviews"
                  />
                </div>
                <div className="mt-3">
                  <DedupBadges dedup={selected.dedup} />
                </div>
                {selected.notes ? (
                  <div className="mt-3 rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--ink-secondary)]">
                    <span className="eyebrow mr-2">Private note</span>
                    {selected.notes}
                  </div>
                ) : null}
              </div>

              {/* Stage sections: order form, review & rating, day-35, seller feedback */}
              {MAIN_STAGES.map((stage) => stageSection(stage))}

              {/* Refund / payout status */}
              <section className="hairline-card overflow-hidden" data-testid="deal-section-refund">
                <div className="flex items-center gap-2 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-4 py-3">
                  <Wallet size={15} strokeWidth={2} className="text-[var(--ink-secondary)]" />
                  <h3 className="section-heading">Refund / payout</h3>
                  <StatusPill status={selected.paid_at ? "paid" : "pending"} />
                </div>
                <dl className="grid grid-cols-2 gap-x-5 gap-y-2 p-4 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-[var(--ink-muted)]">Expected refund</dt>
                    <dd className="font-mono tabular-nums text-[var(--ink)]">{formatPaise(selected.expected_refund_paise)}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ink-muted)]">Buyer UPI</dt>
                    <dd className="truncate font-mono tabular-nums text-[var(--ink)]">{selected.upi_id || "Missing"}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ink-muted)]">Paid date</dt>
                    <dd className="font-mono tabular-nums text-[var(--ink)]">{selected.paid_at ? formatDate(selected.paid_at) : "Not paid yet"}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ink-muted)]">Payout reference</dt>
                    <dd className="truncate font-mono tabular-nums text-[var(--ink)]">
                      {selected.paid_at ? `${selected.payout_method || "—"} · ${selected.payout_ref || "—"}` : "—"}
                    </dd>
                  </div>
                </dl>
              </section>

              {/* All pending proofs summary for quick scan */}
              {pendingAll.length > 0 ? (
                <div className="text-2xs text-[var(--ink-muted)]" data-testid="pending-proofs">
                  {pendingAll.length} file{pendingAll.length === 1 ? "" : "s"} wait for review on this deal.
                </div>
              ) : null}

              <section className="hairline-card overflow-hidden">
                <div className="flex items-center gap-2 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-4 py-3">
                  <MessageSquareWarning size={15} strokeWidth={2} className="text-[var(--red)]" />
                  <h3 className="section-heading">Appeals</h3>
                </div>
                <div className="flex items-center gap-3 border-b border-[var(--ink)]/10 px-4 py-3" data-testid="deal-section-appeal">
                  <span className="eyebrow">Appeal proof</span>
                  <StageChip status={stageStatus(selected, "appeal")} stage="appeal" short={false} />
                </div>
                {selected.appeals.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs font-medium text-[var(--ink-muted)]">No appeals on this deal.</div>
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
              </section>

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
