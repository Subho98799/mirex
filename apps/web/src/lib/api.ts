import type {
  AdminBillingResponse,
  AdminMediator,
  AdminOverview,
  Appeal,
  ApplyImportResponse,
  AuditLog,
  AuthConfig,
  AuthResponse,
  BillingSummary,
  BuyerCampaign,
  BuyerOrdersResponse,
  CollisionAlert,
  CustomFieldDef,
  DedupFlags,
  FollowupItem,
  InvitePreview,
  MediatorCampaign,
  MediatorSlotRequest,
  Order,
  OrderStatus,
  Principal,
  Proof,
  ProofRequirements,
  ProofStage,
  SheetImport,
  SheetImportRow,
  SlotRequest,
} from "@contracts/types";
import { compressImage, type CompressedImage } from "./imageCompress";

function resolveApiBase(): string {
  const explicit = (process.env.NEXT_PUBLIC_API_URL || "").trim().replace(/\/$/, "");
  if (typeof window === "undefined") return explicit || "http://localhost:8000";
  if (!explicit) return `${window.location.protocol}//${window.location.hostname}:8000`;
  try {
    const parsed = new URL(explicit);
    const loopback = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
    if (loopback.has(parsed.hostname) && parsed.hostname !== window.location.hostname) {
      parsed.hostname = window.location.hostname;
      return parsed.toString().replace(/\/$/, "");
    }
  } catch {
    return explicit;
  }
  return explicit;
}

export const API_BASE = resolveApiBase();

// The API lives on a different site (mirex.onrender.com) than the web app
// (mirex.vfinite.com). Some browsers drop cross-site cookies, so we also keep
// the session token and send it as a Bearer header. The HttpOnly cookie stays
// as the primary session and for Google OAuth redirects.
const TOKEN_KEY = "mirex_access_token";

function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setStoredToken(token: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Storage can be blocked (private mode); the HttpOnly cookie still works.
  }
}

export function apiAuthHeaders(): Record<string, string> {
  const token = getStoredToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function clearStoredToken(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export class ApiError extends Error {
  status: number;
  code: string;
  detail: unknown;

  constructor(status: number, code: string, message: string, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong";
}

function parseError(status: number, data: unknown): ApiError {
  if (data && typeof data === "object" && "detail" in data) {
    const detail = (data as { detail: unknown }).detail;
    if (Array.isArray(detail)) {
      const first = detail[0] as { msg?: string; loc?: unknown[] } | undefined;
      const loc = first?.loc?.slice(1).join(".") || "request";
      return new ApiError(status, "VALIDATION_ERROR", `${loc}: ${first?.msg || "Invalid input"}`, detail);
    }
    if (detail && typeof detail === "object") {
      const d = detail as { code?: string; message?: string };
      return new ApiError(status, d.code || "ERROR", d.message || `Request failed (${status})`, detail);
    }
    if (typeof detail === "string") return new ApiError(status, "ERROR", detail, detail);
  }
  if (typeof data === "string" && data.trim()) return new ApiError(status, "ERROR", data.slice(0, 300), data);
  return new ApiError(status, "ERROR", `Request failed (${status})`, data);
}

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  idempotent?: boolean;
  signal?: AbortSignal;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = (options.method || "GET").toUpperCase();
  const headers: Record<string, string> = { ...(options.headers || {}) };
  const token = getStoredToken();
  if (token && !Object.keys(headers).some((h) => h.toLowerCase() === "authorization")) {
    headers.Authorization = `Bearer ${token}`;
  }
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  if (options.idempotent !== false && ["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    if (!Object.keys(headers).some((h) => h.toLowerCase() === "idempotency-key")) {
      headers["Idempotency-Key"] = newIdempotencyKey();
    }
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body,
      credentials: "include",
      cache: "no-store",
      signal: options.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, "NETWORK_ERROR", "Cannot reach the Mirex API. Is it running?");
  }
  if (res.status === 401) clearStoredToken();
  const contentType = res.headers.get("content-type") || "";
  const data: unknown = contentType.includes("application/json") ? await res.json().catch(() => null) : await res.text();
  if (!res.ok) throw parseError(res.status, data);
  return data as T;
}

const get = <T>(path: string, signal?: AbortSignal) => apiFetch<T>(path, { signal });
const post = <T>(path: string, body?: unknown, opts: RequestOptions = {}) => apiFetch<T>(path, { ...opts, method: "POST", body });
const patch = <T>(path: string, body?: unknown, opts: RequestOptions = {}) => apiFetch<T>(path, { ...opts, method: "PATCH", body });

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
export interface OtpRequestResponse {
  ok: boolean;
  channel?: "sms" | "email";
  phone_e164?: string;
  email?: string;
  expires_in_seconds: number;
  resend_cooldown_seconds?: number;
  dev_otp?: string;
}

function rememberSession(res: AuthResponse): AuthResponse {
  if (res.access_token) setStoredToken(res.access_token);
  return res;
}

export const authApi = {
  config: () => get<AuthConfig>("/api/auth/config"),
  // Dormant phone/SMS OTP (503 SMS_OTP_DISABLED unless AUTH_ENABLE_SMS_OTP=true).
  requestOtp: (phone: string) => post<OtpRequestResponse>("/api/auth/buyer/otp/request", { phone }),
  verifyOtp: (phone: string, code: string, displayName?: string) =>
    post<AuthResponse>("/api/auth/buyer/otp/verify", { phone, code, display_name: displayName || undefined }).then(rememberSession),
  // ₹0 fallback: Email OTP via Hostinger SMTP.
  requestEmailOtp: (email: string) => post<OtpRequestResponse>("/api/auth/buyer/email-otp/request", { email }),
  verifyEmailOtp: (email: string, code: string, displayName?: string) =>
    post<AuthResponse>("/api/auth/buyer/email-otp/verify", { email, code, display_name: displayName || undefined }).then(rememberSession),
  // Primary: Google OAuth (ID token credential or authorization code).
  googleLogin: (payload: { credential?: string; code?: string; state?: string }) =>
    post<AuthResponse>("/api/auth/buyer/google", payload).then(rememberSession),
  updateBuyerProfile: (payload: { display_name?: string; whatsapp_number?: string | null }) =>
    patch<{ buyer: NonNullable<AuthResponse["buyer"]>; principal: Principal; access_token: string }>("/api/auth/buyer/profile", payload).then((res) => {
      if (res.access_token) setStoredToken(res.access_token);
      return res;
    }),
  mediatorLogin: (email: string, password: string) =>
    post<AuthResponse>("/api/auth/mediator/login", { email, password }).then(rememberSession),
  adminLogin: (email: string, password: string) =>
    post<AuthResponse>("/api/auth/admin/login", { email, password }).then(rememberSession),
  logout: () => {
    clearStoredToken();
    return post<{ ok: boolean }>("/api/auth/logout");
  },
  me: () => get<Principal>("/api/auth/me"),
};

// ---------------------------------------------------------------------------
// Buyer
// ---------------------------------------------------------------------------
export interface BuyerOrderDetailResponse {
  order: Order;
}

export const buyerApi = {
  invitePreview: (inviteCode: string) => get<InvitePreview>(`/api/invites/${encodeURIComponent(inviteCode)}`),
  join: (inviteCode: string) => post<{ joined: boolean; already_member: boolean; mediator: { id: string; name: string; slug: string } }>("/api/buyer/join", { invite_code: inviteCode }),
  memberships: () => get<{ memberships: Array<{ mediator_id: string; name: string; slug: string; invite_code: string; joined_at: string; active_campaign_count: number }> }>("/api/buyer/memberships"),
  campaigns: () => get<{ campaigns: BuyerCampaign[] }>("/api/campaigns"),
  requestSlot: (campaignId: string, reviewerName: string, note?: string) =>
    post<{ slot_request: SlotRequest; order_id: string; order_status: OrderStatus }>("/api/slot-requests", {
      campaign_id: campaignId,
      reviewer_name: reviewerName,
      note: note || undefined,
    }),
  slotRequests: () => get<{ slot_requests: Array<SlotRequest & { campaign_title: string; platform: string; refund_paise: number; mediator_name: string; order_id: string | null; order_status: OrderStatus | null }> }>("/api/buyer/slot-requests"),
  orders: () => get<BuyerOrdersResponse>("/api/buyer/orders"),
  order: (orderId: string) => get<BuyerOrderDetailResponse>(`/api/buyer/orders/${orderId}`),
  submitOrder: (
    orderId: string,
    payload: {
      marketplace_order_id: string;
      paid_amount_paise: number;
      ordered_at: string;
      delivered_at?: string;
      upi_id?: string;
      whatsapp_number?: string;
      reviewer_name?: string;
      custom_field_values?: Record<string, string>;
      expected_version?: number;
    },
  ) => post<{ order: Order; dedup: DedupFlags }>(`/api/orders/${orderId}/submit-order`, payload),
  markDelivered: (orderId: string, deliveredAt?: string, expectedVersion?: number) =>
    post<{ order: Order }>(`/api/orders/${orderId}/mark-delivered`, {
      delivered_at: deliveredAt || undefined,
      expected_version: expectedVersion,
    }),
  presignProof: (payload: { order_id: string; stage: ProofStage; mime_type: string; size_bytes: number }) =>
    post<{ object_key: string; mime_type: string; max_bytes: number; upload_url: string; method: string; headers: Record<string, string>; expires_in: number }>("/api/proofs/presign", payload),
  commitProof: (
    payload: {
      order_id: string;
      stage: ProofStage;
      object_key: string;
      mime_type: string;
      size_bytes: number;
      sha256_hex: string;
      review_url?: string;
      expected_version?: number;
    },
  ) => post<{ proof: Proof; dedup: DedupFlags; order_status: OrderStatus; order_version: number }>("/api/proofs/commit", payload),
  createAppeal: (orderId: string, reason: string) => post<{ appeal: { id: string; status: string }; order: Order }>(`/api/orders/${orderId}/appeals`, { reason }),
  appeals: (orderId: string) => get<{ appeals: Array<{ id: string; order_id: string; reason: string; status: string; resolution_note: string | null; created_at: string; resolved_at: string | null }> }>(`/api/orders/${orderId}/appeals`),
};

async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function uploadProof(orderId: string, stage: ProofStage, file: File, opts: { expectedVersion?: number; reviewUrl?: string } = {}): Promise<{ commit: Awaited<ReturnType<typeof buyerApi.commitProof>>; compressed: CompressedImage }> {
  const compressed = await compressImage(file);
  const presign = await buyerApi.presignProof({
    order_id: orderId,
    stage,
    mime_type: compressed.mimeType,
    size_bytes: compressed.blob.size,
  });
  let upRes: Response;
  try {
    upRes = await fetch(presign.upload_url, {
      method: presign.method,
      headers: presign.headers,
      body: compressed.blob,
      credentials: "omit",
    });
  } catch {
    throw new ApiError(0, "UPLOAD_FAILED", "Upload failed. Check your connection and retry.");
  }
  if (!upRes.ok) {
    let detail: unknown = null;
    try {
      detail = await upRes.json();
    } catch {
      // ignore
    }
    throw parseError(upRes.status, detail);
  }
  const sha256_hex = await sha256Hex(compressed.blob);
  const commit = await buyerApi.commitProof({
    order_id: orderId,
    stage,
    object_key: presign.object_key,
    mime_type: compressed.mimeType,
    size_bytes: compressed.blob.size,
    sha256_hex,
    review_url: opts.reviewUrl?.trim() || undefined,
    expected_version: opts.expectedVersion,
  });
  return { commit, compressed };
}

// ---------------------------------------------------------------------------
// Mediator
// ---------------------------------------------------------------------------
export interface QueueItem extends Order {
  proofs: Proof[];
  appeals: Appeal[];
  dedup: DedupFlags;
  pending_proof_count: number;
}

export const mediatorApi = {
  sellers: () => get<{ sellers: Array<{ id: string; name: string; code: string; contact_masked: string | null }> }>("/api/mediator/sellers"),
  campaigns: () => get<{ campaigns: MediatorCampaign[] }>("/api/mediator/campaigns"),
  createCampaign: (payload: {
    seller_id?: string;
    seller_name?: string;
    title: string;
    platform: string;
    review_type: string;
    mrp_paise: number;
    user_less_paise: number;
    refund_paise: number;
    return_window_days?: number;
    product_link?: string;
    review_min_days?: number | null;
    review_max_days?: number | null;
    refund_timeline?: string;
    total_slots: number;
    rules_text?: string;
    custom_fields?: CustomFieldDef[];
    proof_requirements?: ProofRequirements;
  }) => post<{ campaign: MediatorCampaign }>("/api/mediator/campaigns", payload),
  patchCampaign: (
    campaignId: string,
    payload: {
      is_active?: boolean;
      rules_text?: string;
      custom_fields?: CustomFieldDef[];
      proof_requirements?: ProofRequirements;
    },
  ) => patch<{ campaign: MediatorCampaign }>(`/api/mediator/campaigns/${campaignId}`, payload),
  slotRequests: (status?: string) => get<{ slot_requests: MediatorSlotRequest[] }>(`/api/mediator/slot-requests${status ? `?status=${encodeURIComponent(status)}` : ""}`),
  decideSlot: (slotRequestId: string, decision: "approve" | "reject", note?: string) =>
    post<{ slot_request: SlotRequest; order: Order; remaining_slots: number }>(`/api/slot-requests/${slotRequestId}/decide`, { decision, note: note || undefined }),
  queue: (limit = 60) => get<{ queue: QueueItem[] }>(`/api/mediator/queue?limit=${limit}`),
  reviewProof: (proofId: string, decision: "approve" | "reject", reviewerNote?: string, expectedVersion?: number) =>
    post<{ proof: Proof; order_status: OrderStatus; order_version: number }>(`/api/proofs/${proofId}/review`, {
      decision,
      reviewer_note: reviewerNote || undefined,
      expected_version: expectedVersion,
    }),
  transitionOrder: (
    orderId: string,
    payload: { to_status: OrderStatus; expected_version?: number; paid_at?: string; payout_method?: string; payout_ref?: string },
  ) => post<{ order: Order; billing_entry?: { id: string; amount_paise: number } }>(`/api/orders/${orderId}/transition`, payload),
  order: (orderId: string) => get<{ order: QueueItem }>(`/api/mediator/orders/${orderId}`),
  orders: (params: Record<string, string | undefined> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    return get<{ orders: Array<Order & { pending_proof_count: number }> }>(`/api/mediator/orders${qs.toString() ? `?${qs}` : ""}`);
  },
  followups: (bucket = "all") => get<{ followups: FollowupItem[]; count: number; bucket: string; today: string }>(`/api/mediator/followups?bucket=${encodeURIComponent(bucket)}`),
  imports: () => get<{ imports: SheetImport[] }>("/api/mediator/imports"),
  importDetail: (importId: string) => get<{ import: SheetImport & { rows: SheetImportRow[] } }>(`/api/mediator/imports/${importId}`),
  dryRunImportFile: (file: File, sellerId?: string, sourceType: "csv" | "gsheet_export" = "csv") => {
    const form = new FormData();
    form.append("file", file);
    if (sellerId) form.append("seller_id", sellerId);
    form.append("source_type", sourceType);
    return post<SheetImport>("/api/mediator/imports/dry-run", form);
  },
  dryRunImportText: (rowsText: string, filename = "pasted-rows.csv", sellerId?: string, sourceType: "csv" | "gsheet_export" = "csv") =>
    post<SheetImport>("/api/mediator/imports/dry-run", { rows_text: rowsText, filename, seller_id: sellerId || undefined, source_type: sourceType }),
  applyImport: (importId: string, forceOverrideRowIds: string[] = []) =>
    post<ApplyImportResponse>(`/api/mediator/imports/${importId}/apply`, { force_override_row_ids: forceOverrideRowIds }),
  billingSummary: () => get<BillingSummary>("/api/mediator/billing/summary"),
  appeals: (status?: string) => get<{ appeals: Array<{ id: string; order_id: string; reason: string; status: string; resolution_note: string | null; created_at: string; resolved_at: string | null; buyer_name: string | null; buyer_phone: string | null; marketplace_order_id: string | null; order_status: OrderStatus; order_version: number }> }>(`/api/mediator/appeals${status ? `?status=${status}` : ""}`),
  resolveAppeal: (appealId: string, status: "resolved" | "rejected", resolutionNote: string, expectedVersion?: number) =>
    post<{ appeal: { id: string; status: string }; order: Order }>(`/api/mediator/appeals/${appealId}/resolve`, {
      status,
      resolution_note: resolutionNote,
      expected_version: expectedVersion,
    }),
};

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
export const adminApi = {
  overview: () => get<AdminOverview>("/api/admin/overview"),
  mediators: () => get<{ mediators: AdminMediator[] }>("/api/admin/mediators"),
  createMediator: (payload: {
    name: string;
    slug: string;
    invite_code: string;
    owner_email: string;
    owner_password: string;
    owner_phone?: string;
    rate_paise_per_deal?: number;
    billing_grace_days?: number;
  }) => post<{ mediator: AdminMediator; owner: { id: string; email: string } }>("/api/admin/mediators", payload),
  patchMediator: (mediatorId: string, payload: { name?: string; rate_paise_per_deal?: number; billing_grace_days?: number; status?: "active" | "suspended" }) =>
    patch<{ mediator: AdminMediator }>(`/api/admin/mediators/${mediatorId}`, payload),
  generateInvoice: (payload: { mediator_id: string; period_start?: string; period_end?: string }) =>
    post<{ billing_period: { id: string; completed_deal_count: number; amount_paise: number; status: string } }>("/api/admin/billing/generate-invoice", payload),
  billing: (params: { mediator_id?: string; status?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.mediator_id) qs.set("mediator_id", params.mediator_id);
    if (params.status) qs.set("status", params.status);
    return get<AdminBillingResponse>(`/api/admin/billing${qs.toString() ? `?${qs}` : ""}`);
  },
  markPaid: (periodId: string, invoiceRef?: string) => post<{ billing_period: { id: string; status: string } }>(`/api/admin/billing/periods/${periodId}/mark-paid`, { invoice_ref: invoiceRef || undefined }),
  setLockState: (mediatorId: string, lockState: "none" | "grace_warning" | "soft_locked" | "hard_locked", reason?: string) =>
    post<{ mediator_id: string; before: string; lock_state: string; reason: string | null }>(`/api/admin/mediators/${mediatorId}/lock-state`, { lock_state: lockState, reason: reason || undefined }),
  alerts: () => get<{ alerts: CollisionAlert[] }>("/api/admin/alerts"),
  auditLogs: (params: { mediator_id?: string; entity_type?: string; action?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return get<{ audit_logs: AuditLog[] }>(`/api/admin/audit-logs${qs.toString() ? `?${qs}` : ""}`);
  },
};
