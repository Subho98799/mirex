"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, Store } from "lucide-react";
import { buyerApi, errorMessage, authApi } from "@/lib/api";
import { formatPaise, PLATFORM_LABELS, REVIEW_TYPE_LABELS } from "@/lib/format";
import type { InvitePreview, Principal } from "@contracts/types";

export default function JoinPage() {
  const params = useParams<{ inviteCode: string }>();
  const router = useRouter();
  const inviteCode = decodeURIComponent(String(params?.inviteCode || ""));
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [me, setMe] = useState<Principal | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [joined, setJoined] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, principal] = await Promise.all([
        buyerApi.invitePreview(inviteCode),
        authApi.me().catch(() => null),
      ]);
      setPreview(p);
      setMe(principal);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [inviteCode]);

  useEffect(() => {
    if (inviteCode) void load();
  }, [inviteCode, load]);

  const join = async () => {
    setJoining(true);
    setError(null);
    try {
      await buyerApi.join(inviteCode);
      setJoined(true);
      window.setTimeout(() => router.push("/deals"), 500);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setJoining(false);
    }
  };

  return (
    <main className="mx-auto min-h-screen w-full max-w-2xl px-4 py-10">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded border border-[var(--accent)] bg-[rgba(34,211,238,0.08)] text-[var(--accent)]">
            <Store size={16} strokeWidth={1.5} />
          </div>
          <div>
            <div className="text-base font-semibold leading-5 tracking-tight">MIREX</div>
            <div className="eyebrow">Invite · {inviteCode}</div>
          </div>
        </div>
        <Link href="/login" className="text-xs text-[var(--ink-secondary)]">
          Sign in
        </Link>
      </div>

      {loading ? (
        <div className="hairline-card space-y-3 p-5">
          <div className="skeleton w-1/3" />
          <div className="skeleton w-2/3" />
          <div className="skeleton h-16 w-full" />
        </div>
      ) : error ? (
        <div className="space-y-4">
          <div className="error-banner" role="alert">
            <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
          <Link href="/login" className="btn">
            Go to sign in
          </Link>
        </div>
      ) : preview ? (
        <div className="space-y-4">
          <div className="hairline-card p-5">
            <div className="eyebrow">You have been invited to</div>
            <h1 className="mt-1 text-xl font-semibold tracking-tight">{preview.mediator.name}</h1>
            <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
              {preview.active_campaign_count} active deal campaign{preview.active_campaign_count === 1 ? "" : "s"}. Join with your mobile number to request a slot. Refunds are paid by the mediator directly to your UPI after verification.
            </p>

            {joined ? (
              <div className="success-banner mt-4" role="status">
                <CheckCircle2 size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <span>Joined {preview.mediator.name}. Opening your deal catalog…</span>
              </div>
            ) : me?.role === "buyer" ? (
              <button type="button" className="btn btn-primary mt-4" onClick={join} disabled={joining} data-testid="join-submit">
                {joining ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <ArrowRight size={14} strokeWidth={1.5} />}
                {joining ? "Joining…" : `Join ${preview.mediator.name}`}
              </button>
            ) : (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Link href={`/login?next=${encodeURIComponent(`/join/${inviteCode}`)}`} className="btn btn-primary" data-testid="join-login-link">
                  Sign in to join
                </Link>
                <span className="text-xs text-[var(--ink-muted)]">
                  {me ? "Buyer accounts only." : "You will return to this invite after Google or Email verification."}
                </span>
              </div>
            )}
          </div>

          <div className="hairline-card overflow-hidden">
            <div className="border-b border-[var(--hairline)] px-4 py-2.5">
              <div className="eyebrow">Available campaigns</div>
            </div>
            {preview.campaigns.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-[var(--ink-muted)]">No active campaigns with open slots right now.</div>
            ) : (
              preview.campaigns.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] px-4 py-3 last:border-b-0">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium">{c.title}</div>
                    <div className="mt-0.5 text-xs text-[var(--ink-muted)]">
                      {PLATFORM_LABELS[c.platform] || c.platform} · {REVIEW_TYPE_LABELS[c.review_type] || c.review_type} · {c.remaining_slots} slot{c.remaining_slots === 1 ? "" : "s"} left
                    </div>
                  </div>
                  <div className="text-right font-mono text-xs tabular-nums text-[var(--ink-secondary)]">
                    <div>Refund {formatPaise(c.refund_paise)}</div>
                    <div className="text-[var(--ink-muted)]">MRP {formatPaise(c.mrp_paise)} · You pay {formatPaise(c.mrp_paise - c.user_less_paise)}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </main>
  );
}
