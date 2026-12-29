"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, Plus, Store } from "lucide-react";
import type { BuyerCampaign } from "@contracts/types";
import { ApiError, buyerApi, errorMessage } from "@/lib/api";
import { formatPaise, PLATFORM_LABELS, REVIEW_TYPE_LABELS } from "@/lib/format";
import BuyerHeader from "@/components/BuyerHeader";
import SlideDrawer from "@/components/ui/SlideDrawer";

interface Membership {
  mediator_id: string;
  name: string;
  slug: string;
  invite_code: string;
  joined_at: string;
  active_campaign_count: number;
}

export default function DealsPage() {
  const router = useRouter();
  const [campaigns, setCampaigns] = useState<BuyerCampaign[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [inviteCode, setInviteCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [selected, setSelected] = useState<BuyerCampaign | null>(null);
  const [reviewerName, setReviewerName] = useState("");
  const [note, setNote] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [requested, setRequested] = useState<{ orderId: string; campaignTitle: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [c, m] = await Promise.all([buyerApi.campaigns(), buyerApi.memberships()]);
      setCampaigns(c.campaigns);
      setMemberships(m.memberships);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace("/login?next=/deals");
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

  const join = async (e: FormEvent) => {
    e.preventDefault();
    if (!inviteCode.trim()) return;
    setJoining(true);
    setJoinError(null);
    try {
      await buyerApi.join(inviteCode.trim());
      setInviteCode("");
      await load();
    } catch (err) {
      setJoinError(errorMessage(err));
    } finally {
      setJoining(false);
    }
  };

  const openRequest = (campaign: BuyerCampaign) => {
    setSelected(campaign);
    setReviewerName("");
    setNote("");
    setRequestError(null);
    setRequested(null);
  };

  const submitRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    if (reviewerName.trim().length < 2) {
      setRequestError("Enter the reviewer name shown on your marketplace account.");
      return;
    }
    setRequesting(true);
    setRequestError(null);
    try {
      const res = await buyerApi.requestSlot(selected.id, reviewerName.trim(), note.trim() || undefined);
      setRequested({ orderId: res.order_id, campaignTitle: selected.title });
    } catch (err) {
      setRequestError(errorMessage(err));
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--canvas)]">
      <BuyerHeader />
      <main className="mx-auto w-full max-w-5xl px-4 py-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="page-title">Deal catalog</h1>
            <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
              Campaigns from mediators you joined. Refunds settle off-platform to your UPI after proof verification.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {memberships.map((m) => (
              <span key={m.mediator_id} className="inline-flex items-center gap-1.5 rounded border border-[var(--hairline)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--ink-secondary)]">
                <Store size={12} strokeWidth={1.5} />
                {m.name}
              </span>
            ))}
          </div>
        </div>

        <form onSubmit={join} className="hairline-card mt-4 flex flex-wrap items-end gap-2 p-3">
          <div className="min-w-[180px] flex-1">
            <label htmlFor="invite-code" className="eyebrow mb-1 block">
              Join a mediator workspace
            </label>
            <input
              id="invite-code"
              data-testid="join-invite-input"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="Invite code (e.g. ARCLIGHT25)"
              className="w-full font-mono text-[13px] uppercase tabular-nums"
              autoCapitalize="characters"
            />
          </div>
          <button type="submit" className="btn" disabled={joining || !inviteCode.trim()} data-testid="join-invite-submit">
            {joining ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Plus size={13} strokeWidth={1.5} />}
            {joining ? "Joining…" : "Join workspace"}
          </button>
          {joinError ? (
            <div className="error-banner w-full" role="alert">
              <AlertCircle size={14} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <span>{joinError}</span>
            </div>
          ) : null}
        </form>

        {error ? (
          <div className="error-banner mt-4" role="alert">
            <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <span>{error}</span>
            <button type="button" className="link-button ml-auto text-xs" onClick={() => void load()}>
              Retry
            </button>
          </div>
        ) : null}

        {loading ? (
          <div className="hairline-card mt-4 divide-y divide-[var(--hairline)]">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between gap-4 p-4">
                <div className="w-2/3 space-y-2">
                  <div className="skeleton w-1/2" />
                  <div className="skeleton w-3/4" />
                </div>
                <div className="skeleton h-8 w-24" />
              </div>
            ))}
          </div>
        ) : campaigns.length === 0 ? (
          <div className="hairline-card mt-4 px-6 py-12 text-center">
            <Store size={22} strokeWidth={1.5} className="mx-auto text-[var(--ink-muted)]" />
            <div className="mt-2 text-sm font-medium text-[var(--ink-secondary)]">No campaigns available yet</div>
            <p className="mx-auto mt-1 max-w-md text-xs text-[var(--ink-muted)]">
              Join a mediator workspace with an invite code above, or ask your mediator for an invite link. Campaigns with open slots will appear here.
            </p>
          </div>
        ) : (
          <div className="hairline-card mt-4 overflow-hidden" data-testid="deals-list">
            <div className="hidden grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,0.7fr))_auto] gap-3 border-b border-[var(--hairline)] bg-[var(--canvas)]/60 px-4 py-2 text-2xs font-semibold uppercase tracking-[0.08em] text-[var(--ink-muted)] md:grid">
              <span>Campaign</span>
              <span className="text-right">MRP</span>
              <span className="text-right">Refund</span>
              <span className="text-right">Your net cost</span>
              <span className="text-right">Slots</span>
              <span />
            </div>
            {campaigns.map((c) => (
              <div
                key={c.id}
                data-testid="deal-row"
                className="grid grid-cols-1 gap-3 border-b border-[var(--hairline)] px-4 py-4 last:border-b-0 md:grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,0.7fr))_auto] md:items-center"
              >
                <div className="min-w-0">
                  <div className="text-[14px] font-medium leading-5 text-[var(--ink)]">{c.title}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--ink-muted)]">
                    <span>{PLATFORM_LABELS[c.platform] || c.platform}</span>
                    <span aria-hidden="true">·</span>
                    <span>{REVIEW_TYPE_LABELS[c.review_type] || c.review_type}</span>
                    <span aria-hidden="true">·</span>
                    <span>{c.return_window_days}-day return window</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-[var(--ink-secondary)]">{c.mediator_name}</span>
                  </div>
                  {c.rules_text ? <div className="mt-1.5 line-clamp-2 text-xs text-[var(--ink-secondary)]">{c.rules_text}</div> : null}
                </div>
                <div className="flex items-center justify-between gap-2 md:block md:text-right">
                  <span className="eyebrow md:hidden">MRP</span>
                  <span className="font-mono text-[13px] tabular-nums text-[var(--ink-secondary)]">{formatPaise(c.mrp_paise)}</span>
                </div>
                <div className="flex items-center justify-between gap-2 md:block md:text-right">
                  <span className="eyebrow md:hidden">Refund</span>
                  <span className="font-mono text-[13px] tabular-nums text-[var(--status-paid)]">{formatPaise(c.refund_paise)}</span>
                </div>
                <div className="flex items-center justify-between gap-2 md:block md:text-right">
                  <span className="eyebrow md:hidden">Your net cost</span>
                  <span className="font-mono text-[13px] tabular-nums text-[var(--ink)]">{formatPaise(c.user_less_paise)}</span>
                </div>
                <div className="flex items-center justify-between gap-2 md:block md:text-right">
                  <span className="eyebrow md:hidden">Slots left</span>
                  <span className="font-mono text-[13px] tabular-nums text-[var(--ink)]">
                    {c.remaining_slots}
                    <span className="text-[var(--ink-muted)]">/{c.total_slots}</span>
                  </span>
                </div>
                <div className="flex md:justify-end">
                  <button type="button" className="btn btn-primary w-full md:w-auto" onClick={() => openRequest(c)} data-testid="request-slot-button">
                    Request Slot
                    <ArrowRight size={13} strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      <SlideDrawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={requested ? "Slot requested" : "Request a slot"}
        subtitle={selected?.title}
        footer={
          requested ? (
            <div className="flex items-center justify-end gap-2">
              <button type="button" className="btn" onClick={() => setSelected(null)}>
                Close
              </button>
              <Link href={`/orders/${requested.orderId}`} className="btn btn-primary" data-testid="slot-requested-open-order">
                Open order
                <ArrowRight size={13} strokeWidth={1.5} />
              </Link>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-2">
              <button type="button" className="btn" onClick={() => setSelected(null)}>
                Cancel
              </button>
              <button type="submit" form="slot-request-form" className="btn btn-primary" disabled={requesting} data-testid="slot-submit">
                {requesting ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
                {requesting ? "Requesting…" : "Submit request"}
              </button>
            </div>
          )
        }
      >
        {selected && !requested ? (
          <form id="slot-request-form" onSubmit={submitRequest} className="space-y-4">
            {requestError ? (
              <div className="error-banner" role="alert">
                <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <span>{requestError}</span>
              </div>
            ) : null}
            <div className="hairline-panel rounded p-3 text-xs">
              <div className="flex items-center justify-between py-1">
                <span className="text-[var(--ink-muted)]">MRP</span>
                <span className="font-mono tabular-nums">{formatPaise(selected.mrp_paise)}</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-[var(--ink-muted)]">Refund after verification</span>
                <span className="font-mono tabular-nums text-[var(--status-paid)]">{formatPaise(selected.refund_paise)}</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-[var(--ink-muted)]">Your net cost</span>
                <span className="font-mono tabular-nums">{formatPaise(selected.user_less_paise)}</span>
              </div>
              <div className="mt-1 border-t border-[var(--hairline)] pt-2 text-[var(--ink-muted)]">
                Slots remaining: <span className="font-mono tabular-nums text-[var(--ink)]">{selected.remaining_slots}</span> · Return window {selected.return_window_days} days
              </div>
            </div>
            <div>
              <label htmlFor="slot-reviewer" className="eyebrow mb-1.5 block">
                Reviewer name on your marketplace account
              </label>
              <input
                id="slot-reviewer"
                data-testid="slot-reviewer"
                required
                minLength={2}
                maxLength={120}
                value={reviewerName}
                onChange={(e) => setReviewerName(e.target.value)}
                placeholder="e.g. Aarav S."
                className="w-full"
              />
            </div>
            <div>
              <label htmlFor="slot-note" className="eyebrow mb-1.5 block">
                Note for the mediator <span className="normal-case tracking-normal text-[var(--ink-muted)]">(optional)</span>
              </label>
              <textarea
                id="slot-note"
                data-testid="slot-note"
                rows={3}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Delivery timeline or anything the mediator should know."
                className="w-full resize-y"
              />
            </div>
            <p className="text-xs text-[var(--ink-muted)]">
              A slot is reserved only when the mediator approves. You will then submit your marketplace order ID from the order page.
            </p>
          </form>
        ) : requested ? (
          <div className="space-y-4">
            <div className="success-banner" role="status">
              <CheckCircle2 size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <span>Request submitted for {requested.campaignTitle}. The mediator will review it shortly.</span>
            </div>
            <div className="hairline-panel rounded p-3 text-xs">
              <div className="eyebrow">Order reference</div>
              <div className="mt-1 break-all font-mono tabular-nums text-[var(--ink)]">{requested.orderId}</div>
              <div className="mt-1 text-[var(--ink-muted)]">Status: REQUESTED. Open the order page to track approval and submit order details once approved.</div>
            </div>
          </div>
        ) : null}
      </SlideDrawer>
    </div>
  );
}
