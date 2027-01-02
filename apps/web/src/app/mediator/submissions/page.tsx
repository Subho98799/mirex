"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, ArrowRight, ExternalLink, FileCheck2, Layers, Search } from "lucide-react";
import type { MediatorCampaign, Order, Proof } from "@contracts/types";
import { errorMessage, mediatorApi, type QueueItem } from "@/lib/api";
import { formatBytes } from "@/lib/imageCompress";
import {
  formatDate,
  formatDateTime,
  formatPaise,
  PLATFORM_LABELS,
  REVIEW_TYPE_LABELS,
  reviewTimelineText,
  shortId,
  STAGE_LABELS,
} from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import { useMediator } from "@/components/MediatorContext";
import CsvAction from "@/components/ui/CsvAction";
import SlideDrawer from "@/components/ui/SlideDrawer";
import StatusPill from "@/components/ui/StatusPill";

type OrderRow = Order & { pending_proof_count?: number };

interface SellerGroup {
  key: string;
  sellerId: string | null;
  sellerName: string;
  orders: OrderRow[];
}

function needsReview(order: OrderRow): boolean {
  return (order.pending_proof_count || 0) > 0 || order.status === "SELLER_APPROVED";
}

function orderDetailValue(label: string, value: ReactNode) {
  return (
    <div>
      <dt className="text-[var(--ink-muted)]">{label}</dt>
      <dd className="mt-0.5 break-words text-[var(--ink)]">{value}</dd>
    </div>
  );
}

export default function MediatorSubmissionsPage() {
  const { summary } = useMediator();
  const lockState = summary?.lock_state || "none";
  const exportsBlocked = lockState === "soft_locked" || lockState === "hard_locked";

  const { data, loading, error, reload } = useAsync(
    () =>
      Promise.all([mediatorApi.campaigns(), mediatorApi.orders({ limit: "500" })]).then(([c, o]) => ({
        campaigns: c.campaigns,
        orders: o.orders as OrderRow[],
      })),
    [],
  );

  const campaigns = data?.campaigns || [];
  const orders = data?.orders || [];

  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<QueueItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const ordersByCampaign = useMemo(() => {
    const map = new Map<string, OrderRow[]>();
    for (const order of orders) {
      const list = map.get(order.campaign_id) || [];
      list.push(order);
      map.set(order.campaign_id, list);
    }
    return map;
  }, [orders]);

  const campaignStats = (campaignId: string) => {
    const list = ordersByCampaign.get(campaignId) || [];
    return {
      total: list.length,
      paid: list.filter((o) => o.status === "PAID").length,
      pending: list.reduce((acc, o) => acc + (o.pending_proof_count || 0), 0),
      action: list.filter(needsReview).length,
    };
  };

  const selectedCampaign = campaigns.find((c) => c.id === selectedCampaignId) || null;

  const sellerGroups = useMemo<SellerGroup[]>(() => {
    if (!selectedCampaignId) return [];
    const q = search.trim().toLowerCase();
    const map = new Map<string, SellerGroup>();
    for (const order of ordersByCampaign.get(selectedCampaignId) || []) {
      const key = order.seller_id || order.seller_name || "unknown-seller";
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          sellerId: order.seller_id || null,
          sellerName: order.seller_name || "Unknown seller",
          orders: [],
        };
        map.set(key, group);
      }
      if (
        q &&
        ![order.marketplace_order_id, order.normalized_order_id, order.buyer_name, order.buyer_phone, order.status]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(q)
      ) {
        continue;
      }
      group.orders.push(order);
    }
    return Array.from(map.values()).filter((g) => g.orders.length > 0 || !q);
  }, [selectedCampaignId, ordersByCampaign, search]);

  const openOrder = async (orderId: string) => {
    setDetailId(orderId);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const res = await mediatorApi.order(orderId);
      setDetail(res.order);
    } catch (err) {
      setDetailError(errorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  };

  const closeOrder = () => {
    setDetailId(null);
    setDetail(null);
    setDetailError(null);
  };

  const refreshAll = () => {
    reload();
  };

  const proofs: Proof[] = detail?.proofs || [];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {selectedCampaign ? (
            <button
              type="button"
              className="mb-2 inline-flex items-center gap-1 text-xs font-semibold text-[var(--ink-secondary)]"
              onClick={() => {
                setSelectedCampaignId(null);
                setSearch("");
              }}
              data-testid="submissions-back"
            >
              <ArrowLeft size={13} strokeWidth={2} /> All campaigns
            </button>
          ) : null}
          <h1 className="page-title">{selectedCampaign ? selectedCampaign.title : "Submissions"}</h1>
          <p className="mt-1 max-w-2xl text-[13px] text-[var(--ink-secondary)]">
            Browse submissions by campaign and seller. Open an order to see its details and every proof uploaded for it.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void refreshAll()}>
          Refresh
        </button>
      </div>

      {error ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{error}</span>
          <button type="button" className="link-button ml-auto text-xs" onClick={() => void refreshAll()}>
            Retry
          </button>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="hairline-card space-y-3 p-4">
              <div className="skeleton h-5 w-2/3" />
              <div className="skeleton h-3 w-1/2" />
              <div className="skeleton h-12 w-full" />
            </div>
          ))}
        </div>
      ) : !selectedCampaign ? (
        campaigns.length === 0 ? (
          <div className="mt-4 hairline-card px-4 py-12 text-center">
            <div className="text-sm font-medium text-[var(--ink)]">No campaigns yet</div>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">Create a campaign first to collect buyer submissions.</p>
            <Link href="/mediator/campaigns" className="btn btn-sm btn-primary mt-4">
              Go to campaigns
            </Link>
          </div>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="submissions-campaign-grid">
            {campaigns.map((campaign: MediatorCampaign) => {
              const stats = campaignStats(campaign.id);
              return (
                <button
                  key={campaign.id}
                  type="button"
                  onClick={() => setSelectedCampaignId(campaign.id)}
                  className="hairline-card group flex flex-col p-4 text-left transition-transform hover:-translate-y-0.5"
                  data-testid="submission-campaign-card"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="eyebrow">{PLATFORM_LABELS[campaign.platform] || campaign.platform}</div>
                      <h2 className="mt-1 break-words text-[15px] font-extrabold leading-snug tracking-[-0.01em] text-[var(--ink)]">
                        {campaign.title}
                      </h2>
                      <div className="mt-1 truncate text-xs text-[var(--ink-secondary)]">{campaign.seller_name}</div>
                    </div>
                    <span className="shrink-0">
                      <StatusPill status={campaign.is_active ? "active" : "inactive"} />
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--hairline)] pt-3 text-xs">
                    <div>
                      <div className="eyebrow">Orders</div>
                      <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums" data-testid="submission-campaign-orders">
                        {stats.total}
                      </div>
                    </div>
                    <div>
                      <div className="eyebrow">Needs action</div>
                      <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--accent)]">{stats.action}</div>
                    </div>
                    <div>
                      <div className="eyebrow">Pending proofs</div>
                      <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums">{stats.pending}</div>
                    </div>
                    <div>
                      <div className="eyebrow">Paid deals</div>
                      <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums">{stats.paid}</div>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--hairline)] pt-3 text-2xs text-[var(--ink-muted)]">
                    <span className="truncate">
                      {REVIEW_TYPE_LABELS[campaign.review_type] || campaign.review_type}
                      {reviewTimelineText(campaign.review_min_days, campaign.review_max_days)
                        ? ` · ${reviewTimelineText(campaign.review_min_days, campaign.review_max_days)}`
                        : ""}
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-[var(--ink)]">
                      View <ArrowRight size={12} strokeWidth={2} />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )
      ) : (
        <div className="mt-4 space-y-4" data-testid="submissions-campaign-detail">
          <div className="hairline-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="eyebrow">
                  {PLATFORM_LABELS[selectedCampaign.platform] || selectedCampaign.platform} · {selectedCampaign.seller_name}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <StatusPill status={selectedCampaign.is_active ? "active" : "inactive"} />
                  <span className="text-xs text-[var(--ink-secondary)]">
                    {REVIEW_TYPE_LABELS[selectedCampaign.review_type] || selectedCampaign.review_type}
                  </span>
                  <span className="font-mono text-xs tabular-nums text-[var(--ink-muted)]">
                    {selectedCampaign.remaining_slots}/{selectedCampaign.total_slots} slots left
                  </span>
                </div>
                {selectedCampaign.product_link ? (
                  <a
                    href={selectedCampaign.product_link}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-flex items-center gap-1 break-all text-xs font-medium text-[var(--accent-secondary)] underline"
                  >
                    <ExternalLink size={12} strokeWidth={2} /> Product link
                  </a>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <CsvAction
                  path={`/api/mediator/exports/order-forms.csv?campaign_id=${selectedCampaign.id}`}
                  filename={`mirex-orders-${shortId(selectedCampaign.id, 8)}.csv`}
                  label={exportsBlocked ? "Export locked" : "Export orders (CSV)"}
                  disabled={exportsBlocked}
                  testId="submissions-export-orders"
                />
                <Link href={`/mediator/queue?campaign=${selectedCampaign.id}`} className="btn btn-sm">
                  <FileCheck2 size={13} strokeWidth={1.5} /> Open verification queue
                </Link>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--hairline)] pt-3 text-xs sm:grid-cols-4">
              <div>
                <div className="eyebrow">Orders</div>
                <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums">{campaignStats(selectedCampaign.id).total}</div>
              </div>
              <div>
                <div className="eyebrow">Refund amount</div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">{formatPaise(selectedCampaign.refund_paise)}</div>
              </div>
              <div>
                <div className="eyebrow">Review timeline</div>
                <div className="mt-0.5 text-xs font-medium">
                  {reviewTimelineText(selectedCampaign.review_min_days, selectedCampaign.review_max_days) || "—"}
                </div>
              </div>
              <div>
                <div className="eyebrow">Refund timeline</div>
                <div className="mt-0.5 truncate text-xs font-medium" title={selectedCampaign.refund_timeline || undefined}>
                  {selectedCampaign.refund_timeline || "—"}
                </div>
              </div>
            </div>
          </div>

          <label className="relative flex max-w-md items-center">
            <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute left-2.5 text-[var(--ink-muted)]" />
            <span className="sr-only">Search orders in this campaign</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order ID, buyer, status…"
              aria-label="Search orders in this campaign"
              className="h-8 w-full pl-8 text-[13px]"
            />
          </label>

          {sellerGroups.length === 0 ? (
            <div className="hairline-card px-4 py-12 text-center">
              <div className="text-sm font-medium text-[var(--ink)]">
                {search.trim() ? "No orders match this search." : "No submissions for this campaign yet."}
              </div>
              <p className="mt-1 text-xs text-[var(--ink-muted)]">
                {search.trim() ? "Try a different order ID or buyer name." : "Orders appear here as buyers submit them."}
              </p>
            </div>
          ) : (
            sellerGroups.map((group) => {
              const groupPending = group.orders.reduce((acc, o) => acc + (o.pending_proof_count || 0), 0);
              return (
                <section key={group.key} className="hairline-card overflow-hidden" data-testid="submission-seller-card">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-4 py-3">
                    <div>
                      <div className="eyebrow">Seller</div>
                      <h2 className="section-heading">{group.sellerName}</h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-2.5 py-0.5 font-mono text-2xs font-bold tabular-nums">
                        {group.orders.length} order{group.orders.length === 1 ? "" : "s"}
                      </span>
                      {groupPending > 0 ? (
                        <span className="rounded-full border border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] px-2.5 py-0.5 text-2xs font-semibold text-[var(--status-pending)]">
                          {groupPending} proof{groupPending === 1 ? "" : "s"} waiting
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="divide-y divide-[var(--ink)]/10">
                    {group.orders.map((order) => (
                      <button
                        key={order.id}
                        type="button"
                        onClick={() => void openOrder(order.id)}
                        className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[#fff8e6]"
                        data-testid="submission-order-row"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-mono text-[13px] font-semibold tabular-nums text-[var(--ink)]">
                            {order.marketplace_order_id || shortId(order.id, 12)}
                          </div>
                          <div className="mt-0.5 truncate text-xs text-[var(--ink-secondary)]">
                            {order.buyer_name || "Buyer"}
                            {order.buyer_phone ? <span className="font-mono tabular-nums text-[var(--ink-muted)]"> · {order.buyer_phone}</span> : null}
                          </div>
                          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-2xs tabular-nums text-[var(--ink-muted)]">
                            <span>Ordered {formatDate(order.ordered_at)}</span>
                            <span>Paid {formatPaise(order.paid_amount_paise)}</span>
                            <span>Refund {formatPaise(order.expected_refund_paise)}</span>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <StatusPill status={order.status} />
                          {(order.pending_proof_count || 0) > 0 ? (
                            <span className="rounded border border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] px-1.5 py-0.5 text-2xs font-medium text-[var(--status-pending)]">
                              {order.pending_proof_count} proof{order.pending_proof_count === 1 ? "" : "s"} waiting
                            </span>
                          ) : order.status === "SELLER_APPROVED" ? (
                            <span className="rounded border border-[var(--hairline)] bg-[var(--canvas-soft)] px-1.5 py-0.5 text-2xs font-medium text-[var(--ink-secondary)]">
                              Ready to pay
                            </span>
                          ) : null}
                        </div>
                        <ArrowRight size={14} strokeWidth={2} className="shrink-0 text-[var(--ink-muted)]" />
                      </button>
                    ))}
                  </div>
                </section>
              );
            })
          )}
        </div>
      )}

      <SlideDrawer
        open={Boolean(detailId)}
        onClose={closeOrder}
        title="Order submission"
        subtitle={detail ? `${detail.marketplace_order_id || shortId(detail.id, 12)} · ${detail.seller_name || ""}` : "Loading…"}
        footer={
          detail ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" className="btn" onClick={closeOrder}>
                Close
              </button>
              <Link href={`/mediator/queue?order=${detail.id}`} className="btn btn-primary">
                <FileCheck2 size={13} strokeWidth={1.5} /> Review in queue
              </Link>
            </div>
          ) : null
        }
      >
        {detailError ? (
          <div className="error-banner" role="alert">
            <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <span>{detailError}</span>
          </div>
        ) : null}
        {detailLoading ? (
          <div className="space-y-3">
            <div className="skeleton h-6 w-1/2" />
            <div className="skeleton h-24 w-full" />
            <div className="skeleton h-32 w-full" />
          </div>
        ) : detail ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="eyebrow">Buyer</div>
                <div className="mt-0.5 text-sm font-semibold">{detail.buyer_name || "Buyer"}</div>
                <div className="font-mono text-xs tabular-nums text-[var(--ink-muted)]">{detail.buyer_phone}</div>
              </div>
              <StatusPill status={detail.status} />
            </div>

            <section className="hairline-card p-3">
              <h3 className="section-heading">Order details</h3>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                {orderDetailValue("Marketplace order ID", detail.marketplace_order_id || "—")}
                {orderDetailValue("Reviewer", detail.reviewer_name || "—")}
                {orderDetailValue("Ordered", formatDate(detail.ordered_at))}
                {orderDetailValue("Delivered", detail.delivered_at ? formatDate(detail.delivered_at) : "Not yet")}
                {orderDetailValue("Paid amount", formatPaise(detail.paid_amount_paise))}
                {orderDetailValue("Expected refund", formatPaise(detail.expected_refund_paise))}
                {orderDetailValue("Return due", formatDate(detail.return_due_at))}
                {orderDetailValue("Paid date", detail.paid_at ? formatDate(detail.paid_at) : "Not paid yet")}
                {orderDetailValue("UPI ID", detail.upi_id || "Missing")}
                {orderDetailValue("WhatsApp", detail.whatsapp_number || "—")}
                {orderDetailValue("Review timeline", reviewTimelineText(detail.review_min_days, detail.review_max_days) || "—")}
                {orderDetailValue("Refund timeline", detail.refund_timeline || "—")}
                {detail.product_link ? (
                  <div className="col-span-full">
                    <dt className="text-[var(--ink-muted)]">Product link</dt>
                    <dd className="mt-0.5">
                      <a href={detail.product_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all font-medium text-[var(--accent-secondary)] underline">
                        <ExternalLink size={12} strokeWidth={2} /> {detail.product_link}
                      </a>
                    </dd>
                  </div>
                ) : null}
                {detail.notes ? (
                  <div className="col-span-full">
                    <dt className="text-[var(--ink-muted)]">Private note</dt>
                    <dd className="mt-0.5 text-[var(--ink-secondary)]">{detail.notes}</dd>
                  </div>
                ) : null}
              </dl>
            </section>

            <section className="hairline-card overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-3 py-2.5">
                <h3 className="section-heading">Submissions</h3>
                <span className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">
                  {proofs.length} file{proofs.length === 1 ? "" : "s"}
                </span>
              </div>
              {proofs.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-[var(--ink-muted)]">No proofs uploaded yet.</div>
              ) : (
                <div className="divide-y divide-[var(--ink)]/10">
                  {proofs.map((proof) => (
                    <div key={proof.id} className="flex items-center gap-3 px-3 py-2.5" data-testid={`submission-proof-${proof.stage}`}>
                      <a
                        href={proof.preview_url || undefined}
                        target="_blank"
                        rel="noreferrer"
                        className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)]"
                        aria-label={`Open ${STAGE_LABELS[proof.stage] || proof.stage} proof`}
                      >
                        {proof.preview_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={proof.preview_url} alt={`${STAGE_LABELS[proof.stage] || proof.stage} proof`} className="h-full w-full object-contain" />
                        ) : (
                          <Layers size={16} strokeWidth={1.5} className="text-[var(--ink-muted)]" />
                        )}
                      </a>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold">{STAGE_LABELS[proof.stage] || proof.stage}</span>
                          <StatusPill status={proof.verified_status} />
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-x-3 font-mono text-2xs tabular-nums text-[var(--ink-muted)]">
                          <span>{formatDateTime(proof.uploaded_at)}</span>
                          <span>{formatBytes(proof.size_bytes)}</span>
                        </div>
                        {proof.reviewer_note ? <div className="mt-0.5 text-2xs text-[var(--ink-secondary)]">Note: {proof.reviewer_note}</div> : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : null}
      </SlideDrawer>
    </div>
  );
}
