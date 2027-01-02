export function formatPaise(paise: number | null | undefined, opts: { sign?: boolean } = {}): string {
  const value = Number(paise || 0) / 100;
  const formatted = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
  return opts.sign && value > 0 ? `+${formatted}` : formatted;
}

export function paiseToInput(paise: number | null | undefined): string {
  return ((Number(paise || 0)) / 100).toFixed(2).replace(/\.00$/, "");
}

export function rupeesToPaise(input: string): number {
  const n = Number(String(input).replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value.length <= 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(d);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function isoDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function daysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return isoDate(d);
}

export function shortId(id: string | null | undefined, len = 8): string {
  if (!id) return "—";
  return id.length > len ? `${id.slice(0, len)}…` : id;
}

export const ORDER_STATUS_LABELS: Record<string, string> = {
  REQUESTED: "Requested",
  SLOT_APPROVED: "Slot approved",
  ORDER_SUBMITTED: "Order submitted",
  REVIEW_SUBMITTED: "Review submitted",
  RETURN_WINDOW_PENDING: "Return window",
  FINAL_PROOF_SUBMITTED: "Final proof submitted",
  SELLER_APPROVED: "Seller approved",
  PAID: "Paid",
  APPEAL_OPEN: "Appeal open",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

export const STATUS_LABELS: Record<string, string> = {
  ...ORDER_STATUS_LABELS,
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  expired: "Expired",
  active: "Active",
  suspended: "Suspended",
  dry_run: "Dry run",
  applied: "Applied",
  failed: "Failed",
  open: "Open",
  under_review: "Under review",
  resolved: "Resolved",
  paid: "Paid",
  invoiced: "Invoiced",
  draft: "Draft",
  none: "Unlocked",
  grace_warning: "Grace warning",
  soft_locked: "Soft locked",
  hard_locked: "Hard locked",
  matched: "Matched",
  unknown_order: "Unknown order",
  already_paid: "Already paid",
  amount_mismatch: "Amount mismatch",
  duplicate_in_file: "Duplicate in file",
  invalid_date: "Invalid date",
  formula_injection: "Formula injection",
};

export const PLATFORM_LABELS: Record<string, string> = {
  amazon: "Amazon",
  flipkart: "Flipkart",
  nykaa: "Nykaa",
  blinkit: "Blinkit",
  zepto: "Zepto",
  myntra: "Myntra",
  snapdeal: "Snapdeal",
  other: "Other",
};

export const REVIEW_TYPE_LABELS: Record<string, string> = {
  order_only: "Only Order Deal",
  image: "Review with Image",
  text: "Text review",
  video: "Video review",
  rating: "Rating",
  negative_review: "Negative Review",
  one_star: "1 Star Rating",
  exchange: "Exchange",
};

export function reviewTimelineText(
  minDays: number | null | undefined,
  maxDays: number | null | undefined,
): string | null {
  const hasMin = minDays !== null && minDays !== undefined;
  const hasMax = maxDays !== null && maxDays !== undefined;
  if (!hasMin && !hasMax) return null;
  if (hasMin && hasMax) {
    if (minDays === 0 && maxDays === 0) return "On delivery day";
    if (minDays === 0) return `On delivery day or up to ${maxDays} days after delivery`;
    return `${minDays}-${maxDays} days after delivery`;
  }
  if (hasMin) return minDays === 0 ? "On delivery day or later" : `At least ${minDays} days after delivery`;
  return `Within ${maxDays} days after delivery`;
}

export const STAGE_LABELS: Record<string, string> = {
  order: "Order screenshot",
  review: "Review",
  final_no_return: "Day-35 No-Return",
  seller_feedback: "Seller feedback",
  appeal: "Appeal",
};

export function statusTone(status: string): "paid" | "pending" | "danger" | "neutral" | "accent" {
  if (["PAID", "approved", "paid", "resolved", "applied", "active", "matched"].includes(status)) return "paid";
  if (
    ["APPEAL_OPEN", "REJECTED", "CANCELLED", "rejected", "soft_locked", "hard_locked", "formula_injection", "amount_mismatch", "duplicate_in_file", "unknown_order", "invalid_date", "already_paid", "suspended", "failed"].includes(status)
  )
    return "danger";
  if (["REQUESTED", "pending", "RETURN_WINDOW_PENDING", "REVIEW_SUBMITTED", "FINAL_PROOF_SUBMITTED", "grace_warning", "dry_run", "invoiced", "open", "under_review"].includes(status)) return "pending";
  if (["SLOT_APPROVED", "ORDER_SUBMITTED", "SELLER_APPROVED"].includes(status)) return "accent";
  return "neutral";
}

export function lockTone(state: string): "paid" | "pending" | "danger" | "neutral" {
  if (state === "none") return "paid";
  if (state === "grace_warning") return "pending";
  if (state === "soft_locked" || state === "hard_locked") return "danger";
  return "neutral";
}
