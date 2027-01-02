"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, CheckCircle2, ImagePlus, Loader2, MessageSquareWarning, Upload } from "lucide-react";
import type { Order, ProofStage } from "@contracts/types";
import { ApiError, authApi, buyerApi, errorMessage, uploadProof } from "@/lib/api";
import { formatBytes } from "@/lib/imageCompress";
import { formatDate, formatDateTime, formatPaise, isoDate, ORDER_STATUS_LABELS, PLATFORM_LABELS, REVIEW_TYPE_LABELS, reviewTimelineText, rupeesToPaise, shortId } from "@/lib/format";
import BuyerHeader from "@/components/BuyerHeader";
import CsvAction from "@/components/ui/CsvAction";
import ProofRail from "@/components/ui/ProofRail";
import SlideDrawer from "@/components/ui/SlideDrawer";
import StatusPill from "@/components/ui/StatusPill";

const APPEALABLE: Order["status"][] = ["ORDER_SUBMITTED", "REVIEW_SUBMITTED", "RETURN_WINDOW_PENDING", "FINAL_PROOF_SUBMITTED", "SELLER_APPROVED"];

const NEXT_STEP_COPY: Partial<Record<Order["status"], string>> = {
  REQUESTED: "Waiting for the mediator to review and approve your slot request.",
  SLOT_APPROVED: "Slot approved. Submit your marketplace order details and the required order screenshot below.",
  ORDER_SUBMITTED: "Order submitted. Mark it delivered when the parcel arrives, then upload review/rating and seller feedback.",
  REVIEW_SUBMITTED: "Review proof submitted. The mediator will verify it; the return-window countdown starts after approval.",
  RETURN_WINDOW_PENDING: "Keep the product until the return window closes, then upload the Day-35 no-return proof.",
  FINAL_PROOF_SUBMITTED: "Final no-return proof submitted. The mediator will verify it and approve the seller payout.",
  SELLER_APPROVED: "Seller approved. The mediator will release your refund to the UPI ID on file and mark the order PAID.",
  PAID: "Refund marked paid by the mediator. Check your UPI app for the credit reference below.",
  APPEAL_OPEN: "Appeal under review. Upload any supporting proof and wait for the mediator's resolution.",
  REJECTED: "This request was rejected by the mediator.",
  CANCELLED: "This order was cancelled.",
};

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const orderId = String(params?.id || "");
  const router = useRouter();

  const [order, setOrder] = useState<Order | null>(null);
  const [buyerWhatsapp, setBuyerWhatsapp] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadStage, setUploadStage] = useState<ProofStage | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadInfo, setUploadInfo] = useState<string | null>(null);

  // Submit-order form
  const [marketplaceOrderId, setMarketplaceOrderId] = useState("");
  const [paidAmount, setPaidAmount] = useState("");
  const [orderedAt, setOrderedAt] = useState(isoDate());
  const [orderScreenshot, setOrderScreenshot] = useState<File | null>(null);
  const [upiId, setUpiId] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [reviewerName, setReviewerName] = useState("");
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [reviewLink, setReviewLink] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Mark delivered
  const [deliveredDate, setDeliveredDate] = useState(isoDate());
  const [markingDelivered, setMarkingDelivered] = useState(false);
  const [deliverError, setDeliverError] = useState<string | null>(null);

  // Appeal drawer
  const [appealOpen, setAppealOpen] = useState(false);
  const [appealReason, setAppealReason] = useState("");
  const [appealBusy, setAppealBusy] = useState(false);
  const [appealError, setAppealError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, principal] = await Promise.all([buyerApi.order(orderId), authApi.me().catch(() => null)]);
      setOrder(res.order);
      if (principal?.role === "buyer") {
        setBuyerWhatsapp(principal.whatsapp_number || principal.phone || "");
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace(`/login?next=/orders/${orderId}`);
        return;
      }
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [orderId, router]);

  useEffect(() => {
    if (orderId) void load();
  }, [orderId, load]);

  useEffect(() => {
    if (!order) return;
    if (order.status === "SLOT_APPROVED") {
      setReviewerName((v) => v || order.reviewer_name || "");
      setWhatsapp((v) => v || order.whatsapp_number || buyerWhatsapp || "");
      setUpiId((v) => v || order.upi_id || "");
    }
  }, [order, buyerWhatsapp]);

  const triggerUpload = (stage: ProofStage) => {
    setUploadError(null);
    setUploadInfo(null);
    setUploadStage(stage);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.click();
    }
  };

  const onFileChosen = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const stage = uploadStage;
    if (!file || !stage || !order) return;
    setUploading(true);
    setUploadError(null);
    setUploadInfo(null);
    const linkStage = stage === "review" || stage === "seller_feedback";
    try {
      const { compressed } = await uploadProof(order.id, stage, file, {
        expectedVersion: order.version,
        reviewUrl: linkStage ? reviewLink : undefined,
      });
      if (linkStage) setReviewLink("");
      setUploadInfo(
        `Uploaded ${stage.replaceAll("_", " ")} proof. Compressed ${formatBytes(compressed.originalBytes)} → ${formatBytes(compressed.compressedBytes)} (${compressed.width}×${compressed.height}, ${compressed.mimeType}).`,
      );
      await load();
    } catch (err) {
      setUploadError(errorMessage(err));
    } finally {
      setUploading(false);
      setUploadStage(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const submitOrder = async (e: FormEvent) => {
    e.preventDefault();
    if (!order) return;
    const paise = rupeesToPaise(paidAmount);
    if (paise <= 0) {
      setSubmitError("Enter the amount you paid in INR.");
      return;
    }
    const hasOrderProof = (order.proofs || []).some((p) => p.stage === "order" && p.verified_status !== "rejected");
    if (!hasOrderProof && !orderScreenshot) {
      setSubmitError("Upload the order screenshot before submitting the order.");
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    let uploadedScreenshot = false;
    try {
      if (!hasOrderProof && orderScreenshot) {
        await uploadProof(order.id, "order", orderScreenshot, { expectedVersion: order.version });
        uploadedScreenshot = true;
        setOrderScreenshot(null);
      }
      await buyerApi.submitOrder(order.id, {
        marketplace_order_id: marketplaceOrderId.trim(),
        paid_amount_paise: paise,
        ordered_at: orderedAt,
        upi_id: upiId.trim() || undefined,
        whatsapp_number: whatsapp.trim() || undefined,
        reviewer_name: reviewerName.trim() || undefined,
        custom_field_values: customValues,
        expected_version: order.version,
      });
      await load();
    } catch (err) {
      setSubmitError(errorMessage(err));
      if (uploadedScreenshot) await load();
    } finally {
      setSubmitting(false);
    }
  };

  const markDelivered = async (e: FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setMarkingDelivered(true);
    setDeliverError(null);
    try {
      await buyerApi.markDelivered(order.id, deliveredDate || undefined, order.version);
      await load();
    } catch (err) {
      setDeliverError(errorMessage(err));
    } finally {
      setMarkingDelivered(false);
    }
  };

  const submitAppeal = async (e: FormEvent) => {
    e.preventDefault();
    if (!order) return;
    if (appealReason.trim().length < 5) {
      setAppealError("Describe the issue in at least 5 characters.");
      return;
    }
    setAppealBusy(true);
    setAppealError(null);
    try {
      await buyerApi.createAppeal(order.id, appealReason.trim());
      setAppealOpen(false);
      setAppealReason("");
      await load();
    } catch (err) {
      setAppealError(errorMessage(err));
    } finally {
      setAppealBusy(false);
    }
  };

  if (loading && !order) {
    return (
      <div className="min-h-screen bg-[var(--canvas)]">
        <BuyerHeader />
        <main className="mx-auto w-full max-w-5xl space-y-4 px-4 py-6">
          <div className="skeleton h-5 w-40" />
          <div className="hairline-card space-y-3 p-5">
            <div className="skeleton h-7 w-1/2" />
            <div className="skeleton w-1/3" />
          </div>
          <div className="hairline-card grid gap-3 p-4 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton h-20 w-full" />
            ))}
          </div>
          <div className="skeleton h-28 w-full" />
        </main>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="min-h-screen bg-[var(--canvas)]">
        <BuyerHeader />
        <main className="mx-auto w-full max-w-3xl px-4 py-8">
          <div className="error-banner" role="alert">
            <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <span>{error || "Order not found"}</span>
          </div>
          <Link href="/orders" className="btn mt-4">
            <ArrowLeft size={13} strokeWidth={1.5} /> Back to orders
          </Link>
        </main>
      </div>
    );
  }

  const proofs = order.proofs || [];
  const appeals = order.appeals || [];
  const hasOpenAppeal = appeals.some((a) => a.status === "open" || a.status === "under_review");
  const canAppeal = APPEALABLE.includes(order.status) && !hasOpenAppeal;
  const netCost = Math.max(0, order.paid_amount_paise - order.expected_refund_paise);
  const reviewTimeline = reviewTimelineText(order.review_min_days, order.review_max_days);
  const appealProofs = proofs.filter((p) => p.stage === "appeal");
  const isDelivered = order.is_delivered ?? Boolean(order.delivered_at && order.delivered_at <= isoDate());
  const hasOrderProof = proofs.some((p) => p.stage === "order" && p.verified_status !== "rejected");
  const nextStepCopy =
    order.status === "ORDER_SUBMITTED" && !isDelivered
      ? "Order submitted. Mark it delivered when the parcel arrives, then upload review/rating and seller feedback."
      : NEXT_STEP_COPY[order.status] || "";

  return (
    <div className="min-h-screen bg-[var(--canvas)]">
      <BuyerHeader />
      <main className="mx-auto w-full max-w-5xl px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link href="/orders" className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-secondary)]">
            <ArrowLeft size={13} strokeWidth={1.5} /> Order ledger
          </Link>
          <CsvAction path="/api/buyer/orders/export.csv" filename="mirex-buyer-orders.csv" label="Export my orders CSV" testId="buyer-export-csv" />
        </div>

        <div className="hairline-card mt-3 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="eyebrow">Order · {shortId(order.id, 12)}</div>
              <h1 className="mt-1 break-all font-mono text-xl font-semibold tracking-tight tabular-nums text-[var(--ink)]">
                {order.marketplace_order_id || "Awaiting marketplace order ID"}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--ink-muted)]">
                <span className="text-[var(--ink-secondary)]">{order.campaign_title}</span>
                <span aria-hidden="true">·</span>
                <span>{order.mediator_name}</span>
                <span aria-hidden="true">·</span>
                <span>{PLATFORM_LABELS[order.platform || ""] || order.platform}</span>
                <span aria-hidden="true">·</span>
                <span>{REVIEW_TYPE_LABELS[order.review_type || ""] || order.review_type}</span>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <div data-testid="order-status">
                <StatusPill status={order.status} />
              </div>
              <span className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">v{order.version} · {ORDER_STATUS_LABELS[order.status] || order.status}</span>
            </div>
          </div>
          <p className="mt-4 border-t border-[var(--hairline)] pt-3 text-[13px] text-[var(--ink-secondary)]">{nextStepCopy}</p>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="hairline-card overflow-hidden">
            <div className="border-b border-[var(--hairline)] px-4 py-2.5">
              <div className="eyebrow">Pricing & settlement</div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3">
              {[
                { label: "Amount paid", value: formatPaise(order.paid_amount_paise), tone: "default" },
                { label: "Expected refund", value: formatPaise(order.expected_refund_paise), tone: "paid" },
                { label: "Your net cost", value: formatPaise(netCost), tone: "default" },
              ].map((m, i) => (
                <div key={m.label} className="p-4" style={{ borderLeft: i === 0 ? "none" : "1px solid var(--hairline)", borderTop: "1px solid var(--hairline)" }}>
                  <div className="eyebrow">{m.label}</div>
                  <div
                    className="mt-1.5 font-mono text-lg font-medium tabular-nums"
                    style={{ color: m.tone === "paid" ? "var(--status-paid)" : "var(--ink)" }}
                  >
                    {m.value}
                  </div>
                </div>
              ))}
            </div>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 border-t border-[var(--hairline)] px-4 py-3 text-xs sm:grid-cols-2">
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--ink-muted)]">Reviewer</dt>
                <dd className="truncate text-[var(--ink-secondary)]">{order.reviewer_name || "—"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--ink-muted)]">Return due</dt>
                <dd className="font-mono tabular-nums text-[var(--ink-secondary)]">{formatDate(order.return_due_at)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--ink-muted)]">UPI ID</dt>
                <dd className="truncate font-mono tabular-nums text-[var(--ink-secondary)]">{order.upi_id || "Not provided"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--ink-muted)]">WhatsApp</dt>
                <dd className="font-mono tabular-nums text-[var(--ink-secondary)]">{order.whatsapp_number || "—"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--ink-muted)]">Ordered</dt>
                <dd className="font-mono tabular-nums text-[var(--ink-secondary)]">{formatDate(order.ordered_at)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--ink-muted)]">Delivered</dt>
                <dd className="font-mono tabular-nums text-[var(--ink-secondary)]">{order.delivered_at ? formatDate(order.delivered_at) : "Not delivered yet"}</dd>
              </div>
              {reviewTimeline ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-[var(--ink-muted)]">Review timeline</dt>
                  <dd className="text-right text-[var(--ink-secondary)]">{reviewTimeline}</dd>
                </div>
              ) : null}
              {order.refund_timeline ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-[var(--ink-muted)]">Refund timeline</dt>
                  <dd className="text-right text-[var(--ink-secondary)]">{order.refund_timeline}</dd>
                </div>
              ) : null}
              {order.product_link ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-[var(--ink-muted)]">Product</dt>
                  <dd className="truncate text-right">
                    <a
                      href={order.product_link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-[#1a73e8] underline decoration-[1.5px] underline-offset-2"
                      data-testid="order-product-link"
                    >
                      View product
                    </a>
                  </dd>
                </div>
              ) : null}
            </dl>
            {(order.custom_fields || []).some((f) => order.custom_field_values?.[f.key]) ? (
              <div className="border-t border-[var(--hairline)] px-4 py-3">
                <div className="eyebrow mb-2">Deal fields</div>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
                  {(order.custom_fields || [])
                    .filter((f) => order.custom_field_values?.[f.key])
                    .map((f) => (
                      <div key={f.key} className="flex justify-between gap-3">
                        <dt className="text-[var(--ink-muted)]">{f.label}</dt>
                        <dd className="max-w-[60%] break-words text-right text-[var(--ink-secondary)]">{order.custom_field_values?.[f.key]}</dd>
                      </div>
                    ))}
                </dl>
              </div>
            ) : null}
            {order.status === "PAID" ? (
              <div className="border-t border-[var(--hairline)] bg-[var(--status-paid-bg)] px-4 py-3 text-xs text-[var(--status-paid)]" data-testid="paid-readout">
                Refund marked <strong>PAID</strong> on <span className="font-mono tabular-nums">{formatDate(order.paid_at)}</span>
                {order.payout_ref ? (
                  <>
                    {" "}· ref <span className="font-mono tabular-nums">{order.payout_ref}</span>
                  </>
                ) : null}
                {order.payout_method ? ` · ${order.payout_method}` : ""}. Paid off-platform by {order.mediator_name}.
              </div>
            ) : null}
          </div>

          <div className="hairline-card p-4">
            <div className="eyebrow">Timeline</div>
            <ol className="mt-2 space-y-2 text-xs">
              <li className="flex justify-between gap-3">
                <span className="text-[var(--ink-muted)]">Created</span>
                <span className="font-mono tabular-nums text-[var(--ink-secondary)]">{formatDateTime(order.created_at)}</span>
              </li>
              <li className="flex justify-between gap-3">
                <span className="text-[var(--ink-muted)]">Last updated</span>
                <span className="font-mono tabular-nums text-[var(--ink-secondary)]">{formatDateTime(order.updated_at)}</span>
              </li>
              <li className="flex justify-between gap-3">
                <span className="text-[var(--ink-muted)]">Return window</span>
                <span className="font-mono tabular-nums text-[var(--ink-secondary)]">
                  {order.delivered_at && order.return_due_at ? `${formatDate(order.delivered_at)} → ${formatDate(order.return_due_at)}` : "Starts on delivery"}
                </span>
              </li>
            </ol>
            <p className="mt-3 border-t border-[var(--hairline)] pt-3 text-xs leading-5 text-[var(--ink-muted)]">
              Mirex never holds or routes your refund. The mediator pays your UPI directly and records the payout reference here.
            </p>
          </div>
        </div>

        {order.status === "ORDER_SUBMITTED" && !order.delivered_at ? (
          <form onSubmit={markDelivered} className="hairline-card mt-4 p-5" data-testid="mark-delivered-form">
            <h2 className="section-heading">Mark order delivered</h2>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              When the parcel arrives, confirm the delivery date. This unlocks review/rating, review link, and seller feedback.
            </p>
            {deliverError ? (
              <div className="error-banner mt-3" role="alert">
                <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <span>{deliverError}</span>
              </div>
            ) : null}
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="md-date" className="eyebrow mb-1.5 block">
                  Delivered date
                </label>
                <input
                  id="md-date"
                  data-testid="mark-delivered-date"
                  type="date"
                  required
                  min={order.ordered_at || undefined}
                  max={isoDate()}
                  value={deliveredDate}
                  onChange={(e) => setDeliveredDate(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={markingDelivered} data-testid="mark-delivered-button">
                {markingDelivered ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
                {markingDelivered ? "Saving…" : "Mark delivered"}
              </button>
            </div>
          </form>
        ) : null}

        <div className="mt-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="section-heading">Proof rail</h2>
            <span className="text-xs text-[var(--ink-muted)]">Images are compressed in your browser (WebP/JPEG, max 1280px, ≤ 3 MB) before upload.</span>
          </div>
          {uploadError ? (
            <div className="error-banner mb-2" role="alert">
              <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <span>{uploadError}</span>
            </div>
          ) : null}
          {uploadInfo ? (
            <div className="success-banner mb-2" role="status">
              <CheckCircle2 size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <span>{uploadInfo}</span>
            </div>
          ) : null}
          <ProofRail
            proofs={proofs}
            status={order.status}
            onUpload={triggerUpload}
            uploadingStage={uploadStage}
            disabled={uploading}
            paidAt={order.paid_at}
            payoutRef={order.payout_ref}
            proofRequirements={order.proof_requirements}
            delivered={isDelivered}
            reviewLink={reviewLink}
            onReviewLinkChange={setReviewLink}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            data-testid="proof-file-input"
            onChange={onFileChosen}
          />
        </div>

        {order.status === "SLOT_APPROVED" ? (
          <form onSubmit={submitOrder} className="hairline-card mt-4 p-5" data-testid="submit-order-form">
            <div className="flex items-center gap-2">
              <ImagePlus size={15} strokeWidth={1.5} className="text-[var(--accent)]" />
              <h2 className="section-heading">Submit order details</h2>
            </div>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              Enter the marketplace order ID, amount, payout details, and the required order screenshot. After delivery, mark the order delivered to unlock review/rating and seller feedback.
            </p>
            {submitError ? (
              <div className="error-banner mt-3" role="alert">
                <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <span>{submitError}</span>
              </div>
            ) : null}
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="sm:col-span-2 lg:col-span-1">
                <label htmlFor="so-marketplace" className="eyebrow mb-1.5 block">
                  Marketplace order ID
                </label>
                <input
                  id="so-marketplace"
                  data-testid="submit-marketplace-id"
                  required
                  value={marketplaceOrderId}
                  onChange={(e) => setMarketplaceOrderId(e.target.value)}
                  placeholder="e.g. AMZ-1006"
                  className="w-full font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="so-paid" className="eyebrow mb-1.5 block">
                  Amount paid (INR)
                </label>
                <input
                  id="so-paid"
                  data-testid="submit-paid-amount"
                  required
                  inputMode="decimal"
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                  placeholder={String((order.paid_amount_paise || 0) / 100 || "1999")}
                  className="w-full font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="so-reviewer" className="eyebrow mb-1.5 block">
                  Reviewer name
                </label>
                <input
                  id="so-reviewer"
                  data-testid="submit-reviewer"
                  value={reviewerName}
                  onChange={(e) => setReviewerName(e.target.value)}
                  placeholder="e.g. Aarav S."
                  className="w-full"
                />
              </div>
              <div>
                <label htmlFor="so-ordered" className="eyebrow mb-1.5 block">
                  Ordered date
                </label>
                <input id="so-ordered" data-testid="submit-ordered-at" type="date" required value={orderedAt} onChange={(e) => setOrderedAt(e.target.value)} className="w-full font-mono tabular-nums" />
              </div>
              <div>
                <label htmlFor="so-upi" className="eyebrow mb-1.5 block">
                  UPI ID for refund
                </label>
                <input id="so-upi" data-testid="submit-upi" value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="name@bank" className="w-full font-mono tabular-nums" />
              </div>
              <div>
                <label htmlFor="so-whatsapp" className="eyebrow mb-1.5 block">
                  WhatsApp number
                </label>
                <input id="so-whatsapp" data-testid="submit-whatsapp" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="+919800000001" className="w-full font-mono tabular-nums" />
              </div>
              {(order.custom_fields || []).map((f) => {
                const id = `cf-${f.key}`;
                const testId = `custom-field-${f.key}`;
                const value = customValues[f.key] || "";
                const onChange = (v: string) => setCustomValues((prev) => ({ ...prev, [f.key]: v }));
                const wide = f.field_type === "textarea";
                return (
                  <div key={f.key} className={wide ? "sm:col-span-2 lg:col-span-3" : ""}>
                    <label htmlFor={id} className="eyebrow mb-1.5 flex items-center gap-2">
                      {f.label}
                      {!f.required ? <span className="text-2xs font-normal normal-case text-[var(--ink-muted)]">Optional</span> : null}
                    </label>
                    {f.field_type === "textarea" ? (
                      <textarea
                        id={id}
                        data-testid={testId}
                        required={f.required}
                        rows={2}
                        value={value}
                        onChange={(e) => onChange(e.target.value)}
                        placeholder={f.placeholder || ""}
                        className="w-full resize-y"
                      />
                    ) : f.field_type === "select" ? (
                      <select id={id} data-testid={testId} required={f.required} value={value} onChange={(e) => onChange(e.target.value)} className="w-full">
                        <option value="">{f.required ? "Select…" : "Optional"}</option>
                        {(f.options || []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={id}
                        data-testid={testId}
                        type={f.field_type === "number" ? "number" : f.field_type === "date" ? "date" : f.field_type === "url" ? "url" : "text"}
                        required={f.required}
                        value={value}
                        onChange={(e) => onChange(e.target.value)}
                        placeholder={f.placeholder || ""}
                        className={`w-full${f.field_type === "number" || f.field_type === "date" || f.field_type === "url" ? " font-mono tabular-nums" : ""}`}
                      />
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-4">
              <label htmlFor="so-order-screenshot" className="eyebrow mb-1.5 flex items-center gap-2">
                Order screenshot
                <span className="text-2xs font-normal normal-case text-[var(--ink-muted)]">Required</span>
              </label>
              {hasOrderProof ? (
                <div className="rounded border border-[var(--hairline)] bg-[var(--canvas-soft)] px-3 py-2 text-xs text-[var(--ink-secondary)]" data-testid="order-screenshot-uploaded">
                  Order screenshot uploaded. You can submit the order now.
                </div>
              ) : (
                <input
                  id="so-order-screenshot"
                  data-testid="submit-order-screenshot"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  required
                  onChange={(e) => setOrderScreenshot(e.target.files?.[0] || null)}
                  className="w-full"
                />
              )}
              <div className="mt-1 text-2xs text-[var(--ink-muted)]">
                Upload a screenshot of your marketplace order confirmation or order details. The order cannot be submitted without it.
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button type="submit" className="btn btn-primary" disabled={submitting} data-testid="submit-order-button">
                {submitting ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
                {submitting ? "Submitting…" : "Submit order details"}
              </button>
            </div>
          </form>
        ) : null}

        <div className="hairline-card mt-4 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] px-4 py-2.5">
            <div className="flex items-center gap-2">
              <MessageSquareWarning size={15} strokeWidth={1.5} className="text-[var(--ink-secondary)]" />
              <h2 className="section-heading">Appeals</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {order.status === "APPEAL_OPEN" ? (
                <button type="button" className="btn btn-sm" onClick={() => triggerUpload("appeal")} disabled={uploading} data-testid="appeal-proof-upload">
                  {uploading && uploadStage === "appeal" ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> : <Upload size={12} strokeWidth={1.5} />}
                  Upload appeal proof
                </button>
              ) : null}
              {canAppeal ? (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => {
                    setAppealReason("");
                    setAppealError(null);
                    setAppealOpen(true);
                  }}
                  data-testid="open-appeal-button"
                >
                  Open appeal
                </button>
              ) : null}
            </div>
          </div>
          {appeals.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[var(--ink-muted)]">
              No appeals on this order. Appeals can be opened from post-order states before payout is completed.
            </div>
          ) : (
            appeals.map((a) => (
              <div key={a.id} className="border-b border-[var(--hairline)] px-4 py-3 last:border-b-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusPill status={a.status} />
                  <span className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{formatDateTime(a.created_at)}</span>
                </div>
                <p className="mt-2 text-[13px] text-[var(--ink)]">{a.reason}</p>
                {a.resolution_note ? (
                  <p className="mt-1.5 rounded border border-[var(--hairline)] bg-[var(--canvas)] px-3 py-2 text-xs text-[var(--ink-secondary)]">
                    Mediator response: {a.resolution_note}
                  </p>
                ) : null}
              </div>
            ))
          )}
          {appealProofs.length > 0 ? (
            <div className="border-t border-[var(--hairline)] px-4 py-3">
              <div className="eyebrow mb-2">Appeal proof</div>
              <div className="flex flex-wrap gap-2">
                {appealProofs.map((p) =>
                  p.preview_url ? (
                    <a key={p.id} href={p.preview_url} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.preview_url} alt="Appeal proof" className="h-14 w-14 rounded border border-[var(--hairline)] object-cover" />
                    </a>
                  ) : null,
                )}
              </div>
            </div>
          ) : null}
        </div>
      </main>

      <SlideDrawer
        open={appealOpen}
        onClose={() => setAppealOpen(false)}
        title="Open an appeal"
        subtitle={order.marketplace_order_id || shortId(order.id)}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="btn" onClick={() => setAppealOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="appeal-form" className="btn btn-primary" disabled={appealBusy} data-testid="appeal-submit">
              {appealBusy ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
              {appealBusy ? "Submitting…" : "Submit appeal"}
            </button>
          </div>
        }
      >
        <form id="appeal-form" onSubmit={submitAppeal} className="space-y-4">
          {appealError ? (
            <div className="error-banner" role="alert">
              <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <span>{appealError}</span>
            </div>
          ) : null}
          <p className="text-xs text-[var(--ink-muted)]">
            The order moves to APPEAL_OPEN and the mediator will review it. After opening the appeal you can upload an appeal proof screenshot.
          </p>
          <div>
            <label htmlFor="appeal-reason" className="eyebrow mb-1.5 block">
              What went wrong?
            </label>
            <textarea
              id="appeal-reason"
              data-testid="appeal-reason"
              required
              minLength={5}
              maxLength={2000}
              rows={5}
              value={appealReason}
              onChange={(e) => setAppealReason(e.target.value)}
              placeholder="Explain why the proof was rejected or why the payout is delayed."
              className="w-full resize-y"
            />
          </div>
        </form>
      </SlideDrawer>
    </div>
  );
}
