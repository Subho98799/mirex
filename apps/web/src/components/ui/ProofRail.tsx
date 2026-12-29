"use client";

import { Check, Circle, Clock, ImageIcon, Upload, X } from "lucide-react";
import type { OrderStatus, Proof, ProofStage } from "@contracts/types";
import { formatDate, STAGE_LABELS } from "@/lib/format";
import StatusPill from "./StatusPill";

const PROOF_STAGES: ProofStage[] = ["order", "review", "final_no_return"];

function uploadAllowed(stage: ProofStage, status: OrderStatus): boolean {
  if (stage === "order") {
    return ["ORDER_SUBMITTED", "REVIEW_SUBMITTED", "RETURN_WINDOW_PENDING", "FINAL_PROOF_SUBMITTED", "SELLER_APPROVED"].includes(status);
  }
  if (stage === "review") return ["ORDER_SUBMITTED", "REVIEW_SUBMITTED"].includes(status);
  if (stage === "final_no_return") return ["RETURN_WINDOW_PENDING", "FINAL_PROOF_SUBMITTED"].includes(status);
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
}: {
  proofs: Proof[];
  status: OrderStatus;
  onUpload?: (stage: ProofStage) => void;
  uploadingStage?: ProofStage | null;
  disabled?: boolean;
  paidAt?: string | null;
  payoutRef?: string | null;
}) {
  const latestByStage = (stage: ProofStage): Proof | null => {
    const list = proofs.filter((p) => p.stage === stage).sort((a, b) => (a.uploaded_at < b.uploaded_at ? 1 : -1));
    return list[0] || null;
  };

  return (
    <div className="hairline-card grid overflow-hidden" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
      {PROOF_STAGES.map((stage, idx) => {
        const proof = latestByStage(stage);
        const verified = proof?.verified_status;
        const isPaidStep = false;
        const canUpload = Boolean(onUpload) && !disabled && uploadAllowed(stage, status) && (!proof || verified === "rejected");
        const complete = verified === "approved" || (stage === "order" && status === "PAID" && !proof);
        const tone = complete ? "paid" : verified === "rejected" ? "danger" : proof ? "pending" : "neutral";
        return (
          <div key={stage} className="min-w-0 p-4" style={{ borderLeft: idx === 0 ? "none" : "1px solid var(--hairline)" }}>
            <div className="flex items-center justify-between gap-2">
              <div className="eyebrow">
                {String(idx + 1).padStart(2, "0")} · {STAGE_LABELS[stage]}
              </div>
              <span
                className="flex h-6 w-6 items-center justify-center rounded-full border"
                style={{
                  color: complete ? "var(--status-paid)" : verified === "rejected" ? "var(--status-danger)" : proof ? "var(--status-pending)" : "var(--ink-muted)",
                  borderColor: "var(--hairline)",
                }}
                aria-hidden="true"
              >
                {complete ? (
                  <Check size={13} strokeWidth={1.5} />
                ) : verified === "rejected" ? (
                  <X size={13} strokeWidth={1.5} />
                ) : proof ? (
                  <Clock size={13} strokeWidth={1.5} />
                ) : (
                  <Circle size={10} strokeWidth={1.5} />
                )}
              </span>
            </div>
            <div className="mt-2 flex items-start gap-3">
              {proof?.preview_url ? (
                <a href={proof.preview_url} target="_blank" rel="noreferrer" className="block shrink-0" aria-label={`Open ${STAGE_LABELS[stage]} proof`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={proof.preview_url}
                    alt={`${STAGE_LABELS[stage]} proof`}
                    className="h-14 w-14 rounded border border-[var(--hairline)] object-cover"
                  />
                </a>
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded border border-dashed border-[var(--hairline-strong)] text-[var(--ink-muted)]">
                  <ImageIcon size={18} strokeWidth={1.5} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                {proof ? (
                  <>
                    <StatusPill status={proof.verified_status} tone={tone} />
                    <div className="mt-1 truncate text-2xs text-[var(--ink-muted)]">{formatDate(proof.uploaded_at)}</div>
                    {proof.reviewer_note ? (
                      <div className="mt-1 line-clamp-2 text-xs text-[var(--ink-secondary)]" title={proof.reviewer_note}>
                        “{proof.reviewer_note}”
                      </div>
                    ) : null}
                  </>
                ) : (
                  <div className="text-xs text-[var(--ink-muted)]">Not uploaded</div>
                )}
                {canUpload && onUpload ? (
                  <button
                    type="button"
                    className="btn btn-sm mt-2"
                    onClick={() => onUpload(stage)}
                    disabled={disabled || uploadingStage === stage}
                    data-testid={`upload-proof-${stage}`}
                  >
                    <Upload size={12} strokeWidth={1.5} />
                    {uploadingStage === stage ? "Uploading…" : proof ? "Re-upload" : "Upload proof"}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
      <div className="min-w-0 p-4" style={{ borderLeft: "1px solid var(--hairline)" }}>
        <div className="flex items-center justify-between gap-2">
          <div className="eyebrow">04 · Paid</div>
          <span
            className="flex h-6 w-6 items-center justify-center rounded-full border"
            style={{
              color: status === "PAID" ? "var(--status-paid)" : "var(--ink-muted)",
              borderColor: "var(--hairline)",
            }}
            aria-hidden="true"
          >
            {status === "PAID" ? <Check size={13} strokeWidth={1.5} /> : <Circle size={10} strokeWidth={1.5} />}
          </span>
        </div>
        <div className="mt-2">
          {status === "PAID" ? (
            <>
              <StatusPill status="PAID" />
              <div className="mt-2 text-xs text-[var(--ink-secondary)]">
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
            <div className="text-xs text-[var(--ink-muted)]">
              Refund is released by the mediator off-platform after final verification.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
