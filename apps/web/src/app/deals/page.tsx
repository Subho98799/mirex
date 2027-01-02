"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, Plus, Store } from "lucide-react";
import type { BuyerCampaign } from "@contracts/types";
import { ApiError, buyerApi, errorMessage } from "@/lib/api";
import { formatPaise, PLATFORM_LABELS, REVIEW_TYPE_LABELS, reviewTimelineText } from "@/lib/format";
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
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <span className="sticker rotate-[-2deg] !bg-[var(--yellow)]">Deal catalog</span>
            <h1 className="mt-4 page-title">Pick a deal. Upload proof. Get paid back.</h1>
            <p className="mt-2 text-[14px] font-medium leading-6 text-[var(--ink-secondary)]">
              Campaigns from mediators you joined. Refunds settle off-platform to your UPI after proof verification —{" "}
              <span className="hand text-[20px] leading-none text-[var(--red)]">never through Mirex.</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {memberships.map((m, i) => (
              <span
                key={m.mediator_id}
                className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--ink)] shadow-[2px_2px_0_var(--ink)]"
              >
                <Store size={13} strokeWidth={2} style={{ color: ["#1a73e8", "#ea4335", "#34a853", "#fbbc05"][i % 4] }} />
                {m.name}
              </span>
            ))}
          </div>
        </div>

        <form onSubmit={join} className="hairline-card mt-6 flex flex-wrap items-end gap-3 p-4">
          <div className="min-w-[200px] flex-1">
            <label htmlFor="invite-code" className="eyebrow mb-1.5 block">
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
          <button type="submit" className="btn btn-primary" disabled={joining || !inviteCode.trim()} data-testid="join-invite-submit">
            {joining ? <Loader2 size={13} strokeWidth={2} className="animate-spin" /> : <Plus size={14} strokeWidth={2.4} />}
            {joining ? "Joining…" : "Join workspace"}
          </button>
          {joinError ? (
            <div className="error-banner w-full" role="alert">
              <AlertCircle size={15} strokeWidth={2} className="mt-0.5 shrink-0" />
              <span>{joinError}</span>
            </div>
          ) : null}
        </form>

        {error ? (
          <div className="error-banner mt-4" role="alert">
            <AlertCircle size={15} strokeWidth={2} className="mt-0.5 shrink-0" />
            <span>{error}</span>
            <button type="button" className="link-button ml-auto text-xs" onClick={() => void load()}>
              Retry
            </button>
          </div>
        ) : null}

        {loading ? (
          <div className="hairline-card mt-5 divide-y divide-[var(--ink)]/10">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between gap-4 p-5">
                <div className="w-2/3 space-y-2.5">
                  <div className="skeleton h-4 w-1/2" />
                  <div className="skeleton w-3/4" />
                </div>
                <div className="skeleton h-9 w-28 rounded-full" />
              </div>
            ))}
          </div>
        ) : campaigns.length === 0 ? (
          <div className="hairline-card mt-5 px-6 py-14 text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-[1.5px] border-[var(--ink)] !bg-[var(--yellow)] text-[var(--ink)] shadow-[3px_3px_0_var(--ink)]">
              <Store size={24} strokeWidth={2} />
            </span>
            <div className="mt-4 text-[18px] font-extrabold tracking-[-0.02em] text-[var(--ink)]">No campaigns available yet</div>
            <p className="mx-auto mt-2 max-w-md text-[13px] font-medium leading-6 text-[var(--ink-muted)]">
              Join a mediator workspace with an invite code above, or ask your mediator for an invite link. Campaigns with open slots will appear here.
            </p>
          </div>
        ) : (
          <div className="hairline-card mt-5 overflow-hidden" data-testid="deals-list">
            <div className="hidden grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,0.7fr))_156px] gap-3 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-5 py-3 text-2xs font-extrabold uppercase tracking-[0.1em] text-[var(--ink-secondary)] md:grid">
              <span>Campaign</span>
              <span className="text-right">MRP</span>
              <span className="text-right">Refund</span>
              <span className="text-right">Your net cost</span>
              <span className="text-right">Slots left</span>
              <span />
            </div>
            {campaigns.map((c, idx) => {
              const dotColor = ["#4285f4", "#ea4335", "#34a853", "#fbbc05"][idx % 4];
              return (
                <div
                  key={c.id}
                  data-testid="deal-row"
                  className="grid grid-cols-1 gap-3 border-b-[1.5px] border-[var(--ink)]/15 px-5 py-5 transition-colors last:border-b-0 hover:bg-[#fffdf5] md:grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,0.7fr))_156px] md:items-center"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      className="mt-1.5 hidden h-3 w-3 shrink-0 rounded-full border-[1.5px] border-[var(--ink)] sm:block"
                      style={{ background: dotColor }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[16px] font-extrabold leading-5 tracking-[-0.025em] text-[var(--ink)]">{c.title}</div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-[var(--ink-muted)]">
                        <span className="rounded-full border border-[var(--ink)]/20 bg-[var(--canvas-soft)] px-2 py-0.5 text-[var(--ink-secondary)]">
                          {PLATFORM_LABELS[c.platform] || c.platform}
                        </span>
                        <span>{REVIEW_TYPE_LABELS[c.review_type] || c.review_type}</span>
                        {reviewTimelineText(c.review_min_days, c.review_max_days) ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{reviewTimelineText(c.review_min_days, c.review_max_days)}</span>
                          </>
                        ) : null}
                        <span aria-hidden="true">·</span>
                        <span className="text-[var(--ink-secondary)]">{c.mediator_name}</span>
                      </div>
                      {c.product_link ? (
                        <a
                          href={c.product_link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1.5 inline-flex items-center gap-1 text-xs font-bold text-[#1a73e8] underline decoration-[1.5px] underline-offset-2"
                          data-testid="deal-product-link"
                        >
                          View product
                          <ArrowRight size={12} strokeWidth={2.4} className="-rotate-45" />
                        </a>
                      ) : null}
                      {c.rules_text ? <div className="mt-2 line-clamp-2 text-xs font-medium leading-5 text-[var(--ink-secondary)]">{c.rules_text}</div> : null}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 md:block md:text-right">
                    <span className="eyebrow md:hidden">MRP</span>
                    <span className="font-mono text-[13px] font-semibold tabular-nums text-[var(--ink-secondary)]">{formatPaise(c.mrp_paise)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 md:block md:text-right">
                    <span className="eyebrow md:hidden">Refund</span>
                    <span className="font-mono text-[14px] font-semibold tabular-nums text-[var(--status-paid)]">{formatPaise(c.refund_paise)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 md:block md:text-right">
                    <span className="eyebrow md:hidden">Your net cost</span>
                    <span className="font-mono text-[14px] font-semibold tabular-nums text-[var(--ink)]">{formatPaise(c.user_less_paise)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 md:block md:text-right">
                    <span className="eyebrow md:hidden">Slots left</span>
                    <span
                      className="inline-flex items-center rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-2.5 py-0.5 font-mono text-xs font-bold tabular-nums text-[var(--ink)]"
                      title={`${c.remaining_slots} of ${c.total_slots} slots left`}
                    >
                      {c.remaining_slots}
                      <span className="ml-1 text-[var(--ink-muted)]">of {c.total_slots} left</span>
                    </span>
                  </div>
                  <div className="flex md:justify-end">
                    <button type="button" className="btn btn-primary w-full md:w-auto" onClick={() => openRequest(c)} data-testid="request-slot-button">
                      Request Slot
                      <ArrowRight size={14} strokeWidth={2.2} />
                    </button>
                  </div>
                </div>
              );
            })}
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
                Slots left: <span className="font-mono tabular-nums text-[var(--ink)]">{selected.remaining_slots} of {selected.total_slots}</span>
                {reviewTimelineText(selected.review_min_days, selected.review_max_days) ? (
                  <> · Review: {reviewTimelineText(selected.review_min_days, selected.review_max_days)}</>
                ) : null}
                {selected.refund_timeline ? <> · Refund: {selected.refund_timeline}</> : null}
              </div>
              {selected.product_link ? (
                <a
                  href={selected.product_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-[#1a73e8] underline decoration-[1.5px] underline-offset-2"
                  data-testid="slot-product-link"
                >
                  View product
                  <ArrowRight size={12} strokeWidth={2.4} className="-rotate-45" />
                </a>
              ) : null}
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
