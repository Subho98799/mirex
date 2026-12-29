"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Loader2, Plus, Power } from "lucide-react";
import type { MediatorCampaign, MediatorSlotRequest } from "@contracts/types";
import { mediatorApi, errorMessage } from "@/lib/api";
import { formatDate, formatPaise, PLATFORM_LABELS, REVIEW_TYPE_LABELS, rupeesToPaise } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import { useMediator } from "@/components/MediatorContext";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import SlideDrawer from "@/components/ui/SlideDrawer";
import StatusPill from "@/components/ui/StatusPill";

const PLATFORMS = ["amazon", "flipkart", "nykaa", "blinkit", "zepto", "myntra", "other"];
const REVIEW_TYPES = ["rating", "text", "image", "video", "exchange"];

export default function MediatorCampaignsPage() {
  const { summary } = useMediator();
  const lockState = summary?.lock_state || "none";
  const softLocked = lockState === "soft_locked" || lockState === "hard_locked";

  const { data, loading, error, reload } = useAsync(
    () =>
      Promise.all([mediatorApi.campaigns(), mediatorApi.sellers(), mediatorApi.slotRequests()]).then(([c, s, sr]) => ({
        campaigns: c.campaigns,
        sellers: s.sellers,
        slots: sr.slot_requests,
      })),
    [],
  );

  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [slotSuccess, setSlotSuccess] = useState<string | null>(null);

  const [toggleBusy, setToggleBusy] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [sellerId, setSellerId] = useState("");
  const [title, setTitle] = useState("");
  const [platform, setPlatform] = useState("amazon");
  const [reviewType, setReviewType] = useState("image");
  const [mrp, setMrp] = useState("1999");
  const [userLess, setUserLess] = useState("499");
  const [refund, setRefund] = useState("1500");
  const [windowDays, setWindowDays] = useState("30");
  const [totalSlots, setTotalSlots] = useState("10");
  const [rulesText, setRulesText] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (!sellerId && data?.sellers.length) setSellerId(data.sellers[0].id);
  }, [data, sellerId]);

  useEffect(() => {
    if (createOpen && !sellerId && data?.sellers.length) setSellerId(data.sellers[0].id);
  }, [createOpen, sellerId, data]);

  const decide = async (slotId: string, decision: "approve" | "reject") => {
    setBusySlot(slotId);
    setSlotError(null);
    setSlotSuccess(null);
    try {
      const res = await mediatorApi.decideSlot(slotId, decision);
      setSlotSuccess(decision === "approve" ? `Slot approved. ${res.remaining_slots} slot(s) remaining.` : "Slot request rejected.");
      reload();
    } catch (err) {
      setSlotError(errorMessage(err));
    } finally {
      setBusySlot(null);
    }
  };

  const toggleActive = async (c: MediatorCampaign) => {
    setToggleBusy(c.id);
    setToggleError(null);
    try {
      await mediatorApi.patchCampaign(c.id, { is_active: !c.is_active });
      reload();
    } catch (err) {
      setToggleError(errorMessage(err));
    } finally {
      setToggleBusy(null);
    }
  };

  const openCreate = () => {
    setCreateError(null);
    setTitle("");
    setRulesText("");
    setMrp("1999");
    setUserLess("499");
    setRefund("1500");
    setWindowDays("30");
    setTotalSlots("10");
    setPlatform("amazon");
    setReviewType("image");
    if (data?.sellers.length) setSellerId(data.sellers[0].id);
    setCreateOpen(true);
  };

  const createCampaign = async (e: FormEvent) => {
    e.preventDefault();
    if (!sellerId) {
      setCreateError("Create a seller first.");
      return;
    }
    const mrpPaise = rupeesToPaise(mrp);
    const lessPaise = rupeesToPaise(userLess);
    const refundPaise = rupeesToPaise(refund);
    const slots = Number(totalSlots);
    if (mrpPaise <= 0 || refundPaise <= 0 || !Number.isInteger(slots) || slots < 1) {
      setCreateError("Enter valid positive amounts and at least one slot.");
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    try {
      await mediatorApi.createCampaign({
        seller_id: sellerId,
        title: title.trim(),
        platform,
        review_type: reviewType,
        mrp_paise: mrpPaise,
        user_less_paise: lessPaise,
        refund_paise: refundPaise,
        return_window_days: Number(windowDays) || 30,
        total_slots: slots,
        rules_text: rulesText.trim() || undefined,
      });
      setCreateOpen(false);
      reload();
    } catch (err) {
      setCreateError(errorMessage(err));
    } finally {
      setCreateBusy(false);
    }
  };

  const slotColumns: LedgerColumn<MediatorSlotRequest>[] = [
    {
      key: "buyer",
      header: "Buyer",
      sortValue: (s) => s.buyer_name || "",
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
      sortValue: (s) => s.campaign_title,
      render: (s) => (
        <div>
          <div className="max-w-[220px] truncate text-[13px]">{s.campaign_title}</div>
          <div className="text-2xs text-[var(--ink-muted)]">
            {PLATFORM_LABELS[s.platform] || s.platform} · {formatPaise(s.refund_paise)} refund · {s.remaining_slots} slots left
          </div>
        </div>
      ),
    },
    { key: "reviewer", header: "Reviewer", render: (s) => <span className="text-xs text-[var(--ink-secondary)]">{s.reviewer_name || "—"}</span> },
    {
      key: "note",
      header: "Note",
      render: (s) => (
        <span className="block max-w-[200px] truncate text-xs text-[var(--ink-muted)]" title={s.note || ""}>
          {s.note || "—"}
        </span>
      ),
    },
    { key: "status", header: "Status", sortValue: (s) => s.status, render: (s) => <StatusPill status={s.status} /> },
    {
      key: "created",
      header: "Requested",
      sortValue: (s) => s.created_at,
      render: (s) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDate(s.created_at)}</span>,
    },
    {
      key: "actions",
      header: "Decision",
      align: "right",
      render: (s) =>
        s.status === "pending" ? (
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busySlot === s.id || softLocked}
              title={softLocked ? "Slot approvals are blocked while billing-locked" : undefined}
              onClick={() => void decide(s.id, "approve")}
              data-testid="slot-approve-button"
            >
              {busySlot === s.id ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> : null}
              Approve
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={busySlot === s.id || softLocked}
              onClick={() => void decide(s.id, "reject")}
              data-testid="slot-reject-button"
            >
              Reject
            </button>
          </div>
        ) : (
          <span className="text-2xs text-[var(--ink-muted)]">Order {s.order_status || "—"}</span>
        ),
    },
  ];

  const campaignColumns: LedgerColumn<MediatorCampaign>[] = [
    {
      key: "title",
      header: "Campaign",
      sortValue: (c) => c.title,
      render: (c) => (
        <div>
          <div className="text-[13px] font-medium">{c.title}</div>
          <div className="text-2xs text-[var(--ink-muted)]">
            {PLATFORM_LABELS[c.platform] || c.platform} · {REVIEW_TYPE_LABELS[c.review_type] || c.review_type} · {c.return_window_days}-day window
          </div>
        </div>
      ),
    },
    { key: "seller", header: "Seller", sortValue: (c) => c.seller_name, render: (c) => <span className="text-xs text-[var(--ink-secondary)]">{c.seller_name}</span> },
    {
      key: "slots",
      header: "Slots",
      align: "right",
      sortValue: (c) => c.remaining_slots,
      render: (c) => (
        <span className="font-mono text-[13px] tabular-nums">
          {c.remaining_slots}
          <span className="text-[var(--ink-muted)]">/{c.total_slots}</span>
        </span>
      ),
    },
    {
      key: "pricing",
      header: "MRP / refund / net",
      align: "right",
      render: (c) => (
        <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">
          {formatPaise(c.mrp_paise)} / {formatPaise(c.refund_paise)} / {formatPaise(c.user_less_paise)}
        </span>
      ),
    },
    {
      key: "pending",
      header: "Pending",
      align: "right",
      sortValue: (c) => c.pending_slot_requests,
      render: (c) => <span className="font-mono text-xs tabular-nums">{c.pending_slot_requests}</span>,
    },
    { key: "active", header: "Status", sortValue: (c) => (c.is_active ? 1 : 0), render: (c) => <StatusPill status={c.is_active ? "active" : "suspended"} label={c.is_active ? "Active" : "Inactive"} /> },
    {
      key: "toggle",
      header: "",
      align: "right",
      render: (c) => (
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          disabled={toggleBusy === c.id || lockState === "hard_locked"}
          onClick={() => void toggleActive(c)}
        >
          {toggleBusy === c.id ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> : <Power size={12} strokeWidth={1.5} />}
          {c.is_active ? "Pause" : "Activate"}
        </button>
      ),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Campaigns & slot approvals</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">Approve buyer slot requests atomically and manage live campaign inventory.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openCreate} disabled={softLocked} title={softLocked ? "Blocked while billing-locked" : undefined} data-testid="new-campaign-button">
          <Plus size={14} strokeWidth={1.5} /> New campaign
        </button>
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

      {slotError ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{slotError}</span>
        </div>
      ) : null}
      {slotSuccess ? (
        <div className="success-banner mt-4" role="status">
          <CheckCircle2 size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{slotSuccess}</span>
        </div>
      ) : null}
      {toggleError ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{toggleError}</span>
        </div>
      ) : null}

      <section className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight">Slot requests</h2>
          <span className="text-xs text-[var(--ink-muted)]">Approve reserves one slot atomically; reject releases nothing.</span>
        </div>
        <LedgerTable
          columns={slotColumns}
          rows={data?.slots || []}
          rowKey={(s) => s.id}
          loading={loading}
          error={null}
          searchPlaceholder="Search buyer, phone, campaign, reviewer…"
          searchText={(s) => [s.buyer_name, s.buyer_phone, s.campaign_title, s.reviewer_name, s.status, s.note].filter(Boolean).join(" ")}
          emptyTitle="No slot requests yet"
          emptyHint="Share your invite code or invite link so buyers can join and request slots."
          initialSort={{ key: "created", dir: "desc" }}
          ariaLabel="Slot requests"
        />
      </section>

      <section className="mt-6">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight">Campaigns</h2>
          <span className="text-xs text-[var(--ink-muted)]">Total {data?.campaigns.length || 0}</span>
        </div>
        <LedgerTable
          columns={campaignColumns}
          rows={data?.campaigns || []}
          rowKey={(c) => c.id}
          loading={loading}
          error={null}
          searchPlaceholder="Search campaign, seller, platform…"
          searchText={(c) => [c.title, c.seller_name, c.platform, c.review_type].join(" ")}
          emptyTitle="No campaigns yet"
          emptyHint="Create your first campaign to open slots for buyers."
          initialSort={{ key: "title", dir: "asc" }}
          ariaLabel="Campaigns"
        />
      </section>

      <SlideDrawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New campaign"
        subtitle="Slots open immediately once the campaign is active."
        width={520}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="campaign-form" className="btn btn-primary" disabled={createBusy} data-testid="campaign-submit">
              {createBusy ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
              {createBusy ? "Creating…" : "Create campaign"}
            </button>
          </div>
        }
      >
        <form id="campaign-form" onSubmit={createCampaign} className="space-y-4">
          {createError ? (
            <div className="error-banner" role="alert">
              <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <span>{createError}</span>
            </div>
          ) : null}
          <div>
            <label htmlFor="c-seller" className="eyebrow mb-1.5 block">
              Seller
            </label>
            <select id="c-seller" data-testid="campaign-seller" value={sellerId} onChange={(e) => setSellerId(e.target.value)} className="w-full" required>
              <option value="" disabled>
                Select seller…
              </option>
              {(data?.sellers || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="c-title" className="eyebrow mb-1.5 block">
              Campaign title
            </label>
            <input id="c-title" data-testid="campaign-title" required minLength={2} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Amazon Home — Image Review" className="w-full" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="c-platform" className="eyebrow mb-1.5 block">
                Platform
              </label>
              <select id="c-platform" data-testid="campaign-platform" value={platform} onChange={(e) => setPlatform(e.target.value)} className="w-full">
                {PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {PLATFORM_LABELS[p] || p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="c-review" className="eyebrow mb-1.5 block">
                Review type
              </label>
              <select id="c-review" data-testid="campaign-review-type" value={reviewType} onChange={(e) => setReviewType(e.target.value)} className="w-full">
                {REVIEW_TYPES.map((r) => (
                  <option key={r} value={r}>
                    {REVIEW_TYPE_LABELS[r] || r}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="c-mrp" className="eyebrow mb-1.5 block">
                MRP (₹)
              </label>
              <input id="c-mrp" data-testid="campaign-mrp" required inputMode="decimal" value={mrp} onChange={(e) => setMrp(e.target.value)} className="w-full font-mono tabular-nums" />
            </div>
            <div>
              <label htmlFor="c-less" className="eyebrow mb-1.5 block">
                User net cost (₹)
              </label>
              <input id="c-less" data-testid="campaign-user-less" required inputMode="decimal" value={userLess} onChange={(e) => setUserLess(e.target.value)} className="w-full font-mono tabular-nums" />
            </div>
            <div>
              <label htmlFor="c-refund" className="eyebrow mb-1.5 block">
                Refund (₹)
              </label>
              <input id="c-refund" data-testid="campaign-refund" required inputMode="decimal" value={refund} onChange={(e) => setRefund(e.target.value)} className="w-full font-mono tabular-nums" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="c-window" className="eyebrow mb-1.5 block">
                Return window (days)
              </label>
              <input id="c-window" data-testid="campaign-window" type="number" min={0} max={365} required value={windowDays} onChange={(e) => setWindowDays(e.target.value)} className="w-full font-mono tabular-nums" />
            </div>
            <div>
              <label htmlFor="c-slots" className="eyebrow mb-1.5 block">
                Total slots
              </label>
              <input id="c-slots" data-testid="campaign-slots" type="number" min={1} max={100000} required value={totalSlots} onChange={(e) => setTotalSlots(e.target.value)} className="w-full font-mono tabular-nums" />
            </div>
          </div>
          <div>
            <label htmlFor="c-rules" className="eyebrow mb-1.5 block">
              Rules shown to buyers
            </label>
            <textarea id="c-rules" data-testid="campaign-rules" rows={3} maxLength={4000} value={rulesText} onChange={(e) => setRulesText(e.target.value)} placeholder="Review requirements, Day-35 no-return proof, payout expectations." className="w-full resize-y" />
          </div>
        </form>
      </SlideDrawer>
    </div>
  );
}
