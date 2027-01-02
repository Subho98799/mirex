"use client";

import { useCallback, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Loader2, Plus, Power, SlidersHorizontal, Trash2 } from "lucide-react";
import type { CustomFieldDef, MediatorCampaign, MediatorSlotRequest, ProofRequirements } from "@contracts/types";
import { mediatorApi, errorMessage } from "@/lib/api";
import { formatDate, formatPaise, paiseToInput, PLATFORM_LABELS, REVIEW_TYPE_LABELS, reviewTimelineText, rupeesToPaise } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import { useMediator } from "@/components/MediatorContext";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import SlideDrawer from "@/components/ui/SlideDrawer";
import StatusPill from "@/components/ui/StatusPill";

const PLATFORMS = ["amazon", "myntra", "flipkart", "blinkit", "zepto", "snapdeal", "nykaa", "other"];
const REVIEW_TYPES = ["order_only", "image", "text", "video", "rating", "negative_review", "one_star", "exchange"];

const DEFAULT_PROOF_REQUIREMENTS: ProofRequirements = {
  order: { enabled: true, required: true },
  review: { enabled: true, required: true },
  final_no_return: { enabled: true, required: true },
  seller_feedback: { enabled: true, required: false },
};

const PROOF_STAGE_ROWS: Array<[keyof ProofRequirements, string, string]> = [
  ["order", "Order screenshot", "Mandatory while submitting the order"],
  ["review", "Review screenshot + link", "Collected after delivery: posted review screenshot and optional review link"],
  ["final_no_return", "Day-35 no-return screenshot", "Proof the product was kept past the return window"],
  ["seller_feedback", "Seller feedback screenshot", "Collected after delivery: optional proof of seller feedback"],
];

const FIELD_TYPES: Array<[CustomFieldDef["field_type"], string]> = [
  ["text", "Short text"],
  ["textarea", "Long text"],
  ["number", "Number"],
  ["date", "Date"],
  ["url", "Link (URL)"],
  ["select", "Dropdown"],
];

interface FieldDraft {
  key: string;
  label: string;
  field_type: CustomFieldDef["field_type"];
  required: boolean;
  placeholder: string;
  optionsText: string;
}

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
  const [sellerName, setSellerName] = useState("");
  const [title, setTitle] = useState("");
  const [platform, setPlatform] = useState("amazon");
  const [customPlatform, setCustomPlatform] = useState("");
  const [reviewType, setReviewType] = useState("image");
  const [mrp, setMrp] = useState("1999");
  const [userLess, setUserLess] = useState("499");
  const [productLink, setProductLink] = useState("");
  const [reviewMinDays, setReviewMinDays] = useState("");
  const [reviewMaxDays, setReviewMaxDays] = useState("");
  const [refundTimeline, setRefundTimeline] = useState("");
  const [totalSlots, setTotalSlots] = useState("10");
  const [rulesText, setRulesText] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const refundAuto = paiseToInput(Math.max(0, rupeesToPaise(mrp) - rupeesToPaise(userLess)));

  const [fieldsCampaign, setFieldsCampaign] = useState<MediatorCampaign | null>(null);
  const [fieldDrafts, setFieldDrafts] = useState<FieldDraft[]>([]);
  const [proofReq, setProofReq] = useState<ProofRequirements | null>(null);
  const [fieldsBusy, setFieldsBusy] = useState(false);
  const [fieldsError, setFieldsError] = useState<string | null>(null);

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
    setTotalSlots("10");
    setPlatform("amazon");
    setCustomPlatform("");
    setReviewType("image");
    setSellerName("");
    setProductLink("");
    setReviewMinDays("");
    setReviewMaxDays("");
    setRefundTimeline("");
    setCreateOpen(true);
  };

  const createCampaign = async (e: FormEvent) => {
    e.preventDefault();
    const seller = sellerName.trim();
    if (!seller) {
      setCreateError("Enter the seller or brand name.");
      return;
    }
    const platformValue = platform === "other" ? customPlatform.trim() : platform;
    if (platformValue.length < 2) {
      setCreateError("Enter the platform name.");
      return;
    }
    const link = productLink.trim();
    if (!link) {
      setCreateError("Enter the product link.");
      return;
    }
    const mrpPaise = rupeesToPaise(mrp);
    const lessPaise = rupeesToPaise(userLess);
    const refundPaise = Math.max(0, mrpPaise - lessPaise);
    const minDays = reviewMinDays.trim() === "" ? null : Number(reviewMinDays);
    const maxDays = reviewMaxDays.trim() === "" ? null : Number(reviewMaxDays);
    if (minDays !== null && (!Number.isInteger(minDays) || minDays < 0)) {
      setCreateError("Review timeline min days must be a whole number of 0 or more.");
      return;
    }
    if (maxDays !== null && (!Number.isInteger(maxDays) || maxDays < 0)) {
      setCreateError("Review timeline max days must be a whole number of 0 or more.");
      return;
    }
    if (minDays !== null && maxDays !== null && maxDays < minDays) {
      setCreateError("Max review days must be equal to or greater than min days.");
      return;
    }
    const slots = Number(totalSlots);
    if (mrpPaise <= 0 || refundPaise <= 0 || !Number.isInteger(slots) || slots < 1) {
      setCreateError("Enter valid positive amounts and at least one slot.");
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    try {
      await mediatorApi.createCampaign({
        seller_name: seller,
        title: title.trim(),
        platform: platformValue,
        review_type: reviewType,
        mrp_paise: mrpPaise,
        user_less_paise: lessPaise,
        refund_paise: refundPaise,
        return_window_days: 30,
        product_link: link,
        review_min_days: minDays,
        review_max_days: maxDays,
        refund_timeline: refundTimeline.trim() || undefined,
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

  const openFields = (c: MediatorCampaign) => {
    setFieldsCampaign(c);
    setFieldsError(null);
    setFieldDrafts(
      (c.custom_fields || []).map((f) => ({
        key: f.key,
        label: f.label,
        field_type: f.field_type,
        required: f.required,
        placeholder: f.placeholder || "",
        optionsText: (f.options || []).join(", "),
      })),
    );
    setProofReq({ ...DEFAULT_PROOF_REQUIREMENTS, ...(c.proof_requirements || {}) });
  };

  const addFieldDraft = () => {
    let n = fieldDrafts.length + 1;
    const keys = new Set(fieldDrafts.map((f) => f.key));
    while (keys.has(`field_${n}`)) n += 1;
    setFieldDrafts((prev) => [...prev, { key: `field_${n}`, label: "", field_type: "text", required: false, placeholder: "", optionsText: "" }]);
  };

  const updateFieldDraft = (index: number, patch: Partial<FieldDraft>) => {
    setFieldDrafts((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  };

  const removeFieldDraft = (index: number) => {
    setFieldDrafts((prev) => prev.filter((_, i) => i !== index));
  };

  const saveFields = async (e: FormEvent) => {
    e.preventDefault();
    if (!fieldsCampaign || !proofReq) return;
    const labels = fieldDrafts.map((f) => f.label.trim());
    if (labels.some((l) => !l)) {
      setFieldsError("Give every custom field a label, or remove it.");
      return;
    }
    setFieldsBusy(true);
    setFieldsError(null);
    try {
      await mediatorApi.patchCampaign(fieldsCampaign.id, {
        proof_requirements: proofReq,
        custom_fields: fieldDrafts.map((f) => ({
          key: f.key,
          label: f.label.trim(),
          field_type: f.field_type,
          required: f.required,
          ...(f.placeholder.trim() ? { placeholder: f.placeholder.trim() } : {}),
          ...(f.field_type === "select"
            ? { options: f.optionsText.split(",").map((s) => s.trim()).filter(Boolean) }
            : {}),
        })),
      });
      setFieldsCampaign(null);
      reload();
    } catch (err) {
      setFieldsError(errorMessage(err));
    } finally {
      setFieldsBusy(false);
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
            {PLATFORM_LABELS[c.platform] || c.platform} · {REVIEW_TYPE_LABELS[c.review_type] || c.review_type}
            {reviewTimelineText(c.review_min_days, c.review_max_days) ? ` · ${reviewTimelineText(c.review_min_days, c.review_max_days)}` : ""}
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
      key: "fields",
      header: "Fields",
      align: "right",
      render: (c) => (
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => openFields(c)}
          disabled={lockState === "hard_locked"}
          data-testid="campaign-fields-button"
        >
          <SlidersHorizontal size={12} strokeWidth={1.5} />
          {c.custom_fields?.length ? `Deal fields (${c.custom_fields.length})` : "Deal fields"}
        </button>
      ),
    },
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
          <h2 className="section-heading">Slot requests</h2>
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
          <h2 className="section-heading">Campaigns</h2>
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
              Seller / brand name
            </label>
            <input
              id="c-seller"
              data-testid="campaign-seller"
              list="seller-suggestions"
              required
              minLength={1}
              maxLength={160}
              value={sellerName}
              onChange={(e) => setSellerName(e.target.value)}
              placeholder="e.g. Lumen Commerce"
              className="w-full"
            />
            <datalist id="seller-suggestions">
              {(data?.sellers || []).map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">Type a seller or brand name. Existing sellers for your workspace appear as suggestions.</p>
          </div>
          <div>
            <label htmlFor="c-title" className="eyebrow mb-1.5 block">
              Campaign title
            </label>
            <input id="c-title" data-testid="campaign-title" required minLength={2} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Amazon Home — Image Review" className="w-full" />
          </div>
          <div>
            <label htmlFor="c-link" className="eyebrow mb-1.5 block">
              Product link
            </label>
            <input id="c-link" data-testid="campaign-product-link" type="url" required maxLength={2000} value={productLink} onChange={(e) => setProductLink(e.target.value)} placeholder="https://www.amazon.in/dp/..." className="w-full" />
            <p className="mt-1 text-xs text-[var(--ink-muted)]">Buyers use this link to open and buy the product.</p>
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
              {platform === "other" ? (
                <input
                  data-testid="campaign-platform-custom"
                  required
                  maxLength={60}
                  value={customPlatform}
                  onChange={(e) => setCustomPlatform(e.target.value)}
                  placeholder="Type platform name"
                  className="mt-2 w-full"
                />
              ) : null}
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
                Refund (₹) auto
              </label>
              <input id="c-refund" data-testid="campaign-refund" readOnly value={refundAuto} className="w-full font-mono tabular-nums" aria-readonly="true" />
              <p className="mt-1 text-2xs text-[var(--ink-muted)]">MRP minus user net cost.</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="c-review-min" className="eyebrow mb-1.5 block">
                Review timeline: min days after delivery
              </label>
              <input id="c-review-min" data-testid="campaign-review-min" type="number" min={0} max={365} value={reviewMinDays} onChange={(e) => setReviewMinDays(e.target.value)} placeholder="e.g. 0 or 4" className="w-full font-mono tabular-nums" />
            </div>
            <div>
              <label htmlFor="c-review-max" className="eyebrow mb-1.5 block">
                Review timeline: max days after delivery
              </label>
              <input id="c-review-max" data-testid="campaign-review-max" type="number" min={0} max={365} value={reviewMaxDays} onChange={(e) => setReviewMaxDays(e.target.value)} placeholder="e.g. 10" className="w-full font-mono tabular-nums" />
            </div>
          </div>
          <p className="text-xs text-[var(--ink-muted)]">
            Set when the buyer must post the review or rating after delivery. Use 0 for same-day. Example: min 4 and max 10 means the review must be posted 4 to 10 days after delivery. Leave blank if there is no fixed timeline.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="c-slots" className="eyebrow mb-1.5 block">
                Total slots
              </label>
              <input id="c-slots" data-testid="campaign-slots" type="number" min={1} max={100000} required value={totalSlots} onChange={(e) => setTotalSlots(e.target.value)} className="w-full font-mono tabular-nums" />
            </div>
            <div>
              <label htmlFor="c-refund-timeline" className="eyebrow mb-1.5 block">
                Refund timeline (optional)
              </label>
              <input id="c-refund-timeline" data-testid="campaign-refund-timeline" maxLength={200} value={refundTimeline} onChange={(e) => setRefundTimeline(e.target.value)} placeholder="e.g. Within 7 days after proof approval" className="w-full" />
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

      <SlideDrawer
        open={Boolean(fieldsCampaign)}
        onClose={() => setFieldsCampaign(null)}
        title="Deal fields & proof steps"
        subtitle={fieldsCampaign?.title}
        width={560}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="btn" onClick={() => setFieldsCampaign(null)}>
              Cancel
            </button>
            <button type="submit" form="campaign-fields-form" className="btn btn-primary" disabled={fieldsBusy} data-testid="campaign-fields-save">
              {fieldsBusy ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
              {fieldsBusy ? "Saving…" : "Save fields"}
            </button>
          </div>
        }
      >
        {proofReq ? (
          <form id="campaign-fields-form" onSubmit={saveFields} className="space-y-5">
            {fieldsError ? (
              <div className="error-banner" role="alert">
                <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <span>{fieldsError}</span>
              </div>
            ) : null}
            <section>
              <h3 className="section-heading">Proof steps</h3>
              <p className="mt-1 text-xs text-[var(--ink-muted)]">
                The order screenshot is always required while submitting the order. Review/rating and seller feedback are asked after delivery. Required optional steps are marked in the proof rail.
              </p>
              <div className="mt-3 space-y-2">
                {PROOF_STAGE_ROWS.map(([stage, label, hint]) => {
                  const lockedStage = stage === "order";
                  return (
                    <div key={stage} className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--hairline)] px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium">{label}</div>
                        <div className="text-2xs text-[var(--ink-muted)]">{hint}</div>
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={lockedStage ? true : proofReq[stage].enabled}
                            disabled={lockedStage}
                            onChange={(e) =>
                              setProofReq((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      [stage]: {
                                        enabled: e.target.checked,
                                        required: e.target.checked ? prev[stage].required : false,
                                      },
                                    }
                                  : prev,
                              )
                            }
                            data-testid={`proof-enabled-${stage}`}
                          />
                          Collect
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={lockedStage ? true : proofReq[stage].required}
                            disabled={lockedStage || !proofReq[stage].enabled}
                            onChange={(e) =>
                              setProofReq((prev) =>
                                prev ? { ...prev, [stage]: { ...prev[stage], required: e.target.checked } } : prev,
                              )
                            }
                            data-testid={`proof-required-${stage}`}
                          />
                          Required
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="section-heading">Custom deal fields</h3>
                  <p className="mt-1 text-xs text-[var(--ink-muted)]">
                    Extra fields shown on the buyer&apos;s order form. Mark any field optional.
                  </p>
                </div>
                <button type="button" className="btn btn-sm" onClick={addFieldDraft} data-testid="add-custom-field">
                  <Plus size={12} strokeWidth={1.5} /> Add field
                </button>
              </div>
              {fieldDrafts.length === 0 ? (
                <div className="mt-3 rounded border border-dashed border-[var(--hairline)] px-3 py-4 text-center text-xs text-[var(--ink-muted)]">
                  No custom fields yet. Buyers only see the standard order fields.
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  {fieldDrafts.map((f, idx) => (
                    <div key={f.key} className="rounded border border-[var(--hairline)] p-3">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <label htmlFor={`cf-label-${f.key}`} className="eyebrow mb-1 block">
                            Field label
                          </label>
                          <input
                            id={`cf-label-${f.key}`}
                            data-testid={`custom-field-label-${idx}`}
                            value={f.label}
                            onChange={(e) => updateFieldDraft(idx, { label: e.target.value })}
                            placeholder="e.g. Seller feedback link"
                            className="w-full"
                          />
                        </div>
                        <div className="w-36 shrink-0">
                          <label htmlFor={`cf-type-${f.key}`} className="eyebrow mb-1 block">
                            Type
                          </label>
                          <select
                            id={`cf-type-${f.key}`}
                            data-testid={`custom-field-type-${idx}`}
                            value={f.field_type}
                            onChange={(e) => updateFieldDraft(idx, { field_type: e.target.value as CustomFieldDef["field_type"] })}
                            className="w-full"
                          >
                            {FIELD_TYPES.map(([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost mt-4 shrink-0"
                          onClick={() => removeFieldDraft(idx)}
                          aria-label={`Remove ${f.label || "field"}`}
                          data-testid={`remove-custom-field-${idx}`}
                        >
                          <Trash2 size={12} strokeWidth={1.5} />
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-4">
                        <label className="flex items-center gap-1.5 text-xs">
                          <input
                            type="checkbox"
                            checked={f.required}
                            onChange={(e) => updateFieldDraft(idx, { required: e.target.checked })}
                            data-testid={`custom-field-required-${idx}`}
                          />
                          Required
                        </label>
                        <span className="text-2xs text-[var(--ink-muted)]">{f.required ? "Buyer must fill this" : "Optional for buyer"}</span>
                      </div>
                      {f.field_type === "select" ? (
                        <div className="mt-2">
                          <label htmlFor={`cf-options-${f.key}`} className="eyebrow mb-1 block">
                            Options (comma separated)
                          </label>
                          <input
                            id={`cf-options-${f.key}`}
                            value={f.optionsText}
                            onChange={(e) => updateFieldDraft(idx, { optionsText: e.target.value })}
                            placeholder="Small, Medium, Large"
                            className="w-full"
                          />
                        </div>
                      ) : (
                        <div className="mt-2">
                          <label htmlFor={`cf-ph-${f.key}`} className="eyebrow mb-1 block">
                            Placeholder (optional)
                          </label>
                          <input
                            id={`cf-ph-${f.key}`}
                            value={f.placeholder}
                            onChange={(e) => updateFieldDraft(idx, { placeholder: e.target.value })}
                            className="w-full"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </form>
        ) : null}
      </SlideDrawer>
    </div>
  );
}
