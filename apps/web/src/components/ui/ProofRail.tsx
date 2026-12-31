"use client";

import { Check, Circle, Clock, ImageIcon, Link2, Upload, X } from "lucide-react";
import type { OrderStatus, Proof, ProofRequirements, ProofStage } from "@contracts/types";
import { formatDate, STAGE_LABELS } from "@/lib/format";
import StatusPill from "./StatusPill";

const PROOF_STAGES: ProofStage[] = ["order", "review", "final_no_return", "seller_feedback"];
const STEP_COLORS = ["#4285f4", "#ea4335", "#fbbc05", "#7c5cff"];

function uploadAllowed(stage: ProofStage, status: OrderStatus, delivered: boolean): boolean {
  if (stage === "order") {
    // First upload happens in the order submission form; re-upload is allowed after submission.
    return ["ORDER_SUBMITTED", "REVIEW_SUBMITTED", "RETURN_WINDOW_PENDING", "FINAL_PROOF_SUBMITTED", "SELLER_APPROVED"].includes(status);
  }
  if (stage === "review") return delivered && ["ORDER_SUBMITTED", "REVIEW_SUBMITTED"].includes(status);
  if (stage === "final_no_return") return ["RETURN_WINDOW_PENDING", "FINAL_PROOF_SUBMITTED"].includes(status);
  if (stage === "seller_feedback") {
    return delivered && ["ORDER_SUBMITTED", "REVIEW_SUBMITTED", "RETURN_WINDOW_PENDING", "FINAL_PROOF_SUBMITTED", "SELLER_APPROVED"].includes(status);
  }
  return status === "APPEAL_OPEN";
}

export default function ProofRail({
  proofs,
  status,
  onUpload,
  uploadingStage = null,
  disabled = false,
  paidAt,
  payoutRef,
  proofRequirements,
  delivered = false,
  reviewLink = "",
  onReviewLinkChange,
}: {
  proofs: Proof[];
  status: OrderStatus;
  onUpload?: (stage: ProofStage) => void;
  uploadingStage?: ProofStage | null;
  disabled?: boolean;
  paidAt?: string | null;
  payoutRef?: string | null;
  proofRequirements?: ProofRequirements;
  delivered?: boolean;
  reviewLink?: string;
  onReviewLinkChange?: (value: string) => void;
}) {
  const latestByStage = (stage: ProofStage): Proof | null => {
    const list = proofs.filter((p) => p.stage === stage).sort((a, b) => (a.uploaded_at < b.uploaded_at ? 1 : -1));
    return list[0] || null;
  };
  const paidStep = String(PROOF_STAGES.length + 1).padStart(2, "0");

  return (
    <div className="hairline-card grid overflow-hidden" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
      {PROOF_STAGES.map((stage, idx) => {
        const proof = latestByStage(stage);
        const verified = proof?.verified_status;
        const stageReq = proofRequirements?.[stage as keyof ProofRequirements];
        const stageEnabled = stageReq ? stageReq.enabled : true;
        const stageRequired = stage === "order" ? true : stageReq ? stageReq.required : stage !== "seller_feedback";
        const lockedByDelivery = (stage === "review" || stage === "seller_feedback") && !delivered;
        const awaitingOrderForm = stage === "order" && status === "SLOT_APPROVED";
        const canUpload = Boolean(onUpload) && !disabled && stageEnabled && uploadAllowed(stage, status, delivered) && (!proof || verified === "rejected");
        const complete = verified === "approved" || (stage === "order" && status === "PAID" && !proof);
        const tone = complete ? "paid" : verified === "rejected" ? "danger" : proof ? "pending" : "neutral";
        const linkStage = stage === "review" || stage === "seller_feedback";
        return (
          <div key={stage} className="min-w-0 p-4" style={{ borderLeft: idx === 0 ? "none" : "1.5px solid var(--ink)" }}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)] font-mono text-[11px] font-bold tabular-nums text-[var(--ink)] shadow-[1.5px_1.5px_0_var(--ink)]"
                  style={{ background: STEP_COLORS[idx] }}
                >
                  {String(idx + 1).padStart(2, "0")}
                </span>
                <div className="eyebrow truncate">{STAGE_LABELS[stage]}</div>
              </div>
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)]"
                style={{
                  background: complete
                    ? "var(--green)"
                    : verified === "rejected"
                      ? "var(--red)"
                      : proof
                        ? "var(--yellow)"
                        : "var(--surface)",
                  color: complete || verified === "rejected" ? "#ffffff" : "var(--ink)",
                }}
                aria-hidden="true"
              >
                {complete ? (
                  <Check size={13} strokeWidth={2.8} />
                ) : verified === "rejected" ? (
                  <X size={13} strokeWidth={2.8} />
                ) : proof ? (
                  <Clock size={13} strokeWidth={2.2} />
                ) : (
                  <Circle size={9} strokeWidth={2} />
                )}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-2xs">
              {lockedByDelivery ? (
                <span className="font-semibold uppercase tracking-wide text-[var(--ink-muted)]">After delivery</span>
              ) : stageEnabled ? (
                <span className="font-semibold uppercase tracking-wide text-[var(--ink-muted)]">{stageRequired ? "Required" : "Optional"}</span>
              ) : (
                <span className="font-semibold uppercase tracking-wide text-[var(--ink-muted)]">Not collected</span>
              )}
            </div>
            <div className="mt-2 flex items-start gap-3">
              {proof?.preview_url ? (
                <a href={proof.preview_url} target="_blank" rel="noreferrer" className="block shrink-0" aria-label={`Open ${STAGE_LABELS[stage]} proof`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={proof.preview_url}
                    alt={`${STAGE_LABELS[stage]} proof`}
                    className="h-16 w-16 rounded-xl border-[1.5px] border-[var(--ink)] object-cover shadow-[2px_2px_0_var(--ink)]"
                  />
                </a>
              ) : (
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border-[1.5px] border-dashed border-[var(--ink)]/35 bg-[var(--canvas)] text-[var(--ink-muted)]">
                  <ImageIcon size={20} strokeWidth={1.8} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                {proof ? (
                  <>
                    <StatusPill status={proof.verified_status} tone={tone} />
                    <div className="mt-1.5 font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{formatDate(proof.uploaded_at)}</div>
                    {proof.reviewer_note ? (
                      <div className="mt-1 line-clamp-2 text-xs font-medium text-[var(--ink-secondary)]" title={proof.reviewer_note}>
                        “{proof.reviewer_note}”
                      </div>
                    ) : null}
                    {proof.review_url ? (
                      <a
                        href={proof.review_url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1.5 inline-flex max-w-full items-center gap-1 truncate text-xs font-medium text-[var(--accent-secondary)] underline"
                      >
                        <Link2 size={11} strokeWidth={2} className="shrink-0" />
                        Review link
                      </a>
                    ) : null}
                  </>
                ) : (
                  <div className="text-xs font-semibold text-[var(--ink-muted)]">
                    {lockedByDelivery
                      ? "Unlocks after delivery"
                      : awaitingOrderForm
                        ? "Upload in the order form"
                        : stageEnabled
                          ? "Not uploaded"
                          : "No upload needed"}
                  </div>
                )}
                {canUpload && onUpload ? (
                  <>
                    {linkStage && onReviewLinkChange ? (
                      <div className="mt-2.5">
                        <label htmlFor={`proof-link-${stage}`} className="sr-only">
                          {stage === "review" ? "Review link" : "Seller feedback link"}
                        </label>
                        <input
                          id={`proof-link-${stage}`}
                          data-testid={`proof-link-${stage}`}
                          type="url"
                          value={reviewLink}
                          onChange={(e) => onReviewLinkChange(e.target.value)}
                          placeholder={stage === "review" ? "Paste review link (optional)" : "Paste feedback link (optional)"}
                          className="h-8 w-full text-xs"
                        />
                        <div className="mt-1 text-2xs text-[var(--ink-muted)]">Add the link before uploading the screenshot.</div>
                      </div>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-sm mt-2.5"
                      onClick={() => onUpload(stage)}
                      disabled={disabled || uploadingStage === stage}
                      data-testid={`upload-proof-${stage}`}
                    >
                      <Upload size={12} strokeWidth={2.2} />
                      {uploadingStage === stage ? "Uploading…" : proof ? "Re-upload" : "Upload proof"}
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
      <div className="min-w-0 p-4" style={{ borderLeft: "1.5px solid var(--ink)" }}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--green)] font-mono text-[11px] font-bold tabular-nums text-white shadow-[1.5px_1.5px_0_var(--ink)]">
              {paidStep}
            </span>
            <div className="eyebrow">Paid</div>
          </div>
          <span
            className="flex h-6 w-6 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)]"
            style={{
              background: status === "PAID" ? "var(--green)" : "var(--surface)",
              color: status === "PAID" ? "#ffffff" : "var(--ink-muted)",
            }}
            aria-hidden="true"
          >
            {status === "PAID" ? <Check size={13} strokeWidth={2.8} /> : <Circle size={9} strokeWidth={2} />}
          </span>
        </div>
        <div className="mt-3">
          {status === "PAID" ? (
            <>
              <StatusPill status="PAID" />
              <div className="mt-2 text-xs font-semibold text-[var(--ink-secondary)]">
                <div>
                  Paid on <span className="font-mono tabular-nums text-[var(--ink)]">{formatDate(paidAt)}</span>
                </div>
                {payoutRef ? (
                  <div className="mt-0.5 truncate">
                    Ref <span className="font-mono tabular-nums text-[var(--ink)]">{payoutRef}</span>
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="text-xs font-medium leading-5 text-[var(--ink-muted)]">
              Refund is released by the mediator off-platform after final verification.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
