// MIREX shared TypeScript contracts (mirrors apps/api OpenAPI + Pydantic models).

export type Role = "buyer" | "mediator_user" | "platform_admin";
export type OrderStatus =
  | "REQUESTED"
  | "SLOT_APPROVED"
  | "ORDER_SUBMITTED"
  | "REVIEW_SUBMITTED"
  | "RETURN_WINDOW_PENDING"
  | "FINAL_PROOF_SUBMITTED"
  | "SELLER_APPROVED"
  | "PAID"
  | "APPEAL_OPEN"
  | "REJECTED"
  | "CANCELLED";

export type ProofStage = "order" | "review" | "final_no_return" | "seller_feedback" | "appeal";
export interface ProofRequirement {
  enabled: boolean;
  required: boolean;
}
export type ProofRequirements = Record<"order" | "review" | "final_no_return" | "seller_feedback", ProofRequirement>;
export type CustomFieldType = "text" | "textarea" | "number" | "date" | "url" | "select";
export interface CustomFieldDef {
  key: string;
  label: string;
  field_type: CustomFieldType;
  required: boolean;
  placeholder?: string;
  options?: string[];
}
export type ProofVerifiedStatus = "pending" | "approved" | "rejected";
export type LockState = "none" | "grace_warning" | "soft_locked" | "hard_locked";
export type MatchStatus =
  | "matched"
  | "unknown_order"
  | "already_paid"
  | "amount_mismatch"
  | "duplicate_in_file"
  | "invalid_date"
  | "formula_injection";

export interface DedupFlags {
  duplicate_in_tenant: boolean;
  cross_mediator_collision_detected: boolean;
  match_count_bucket: "0" | "1" | "2+";
}

export interface ApiErrorDetail {
  code: string;
  message: string;
  [key: string]: unknown;
}

export interface Principal {
  id: string;
  role: Role;
  buyer_id: string | null;
  mediator_id: string | null;
  mediator_user_id: string | null;
  admin_id: string | null;
  email: string | null;
  display_name: string | null;
  phone: string | null;
  whatsapp_number?: string | null;
  user_role: string | null;
  mediator?: {
    name: string;
    invite_code: string;
    lock_state: LockState;
    rate_paise_per_deal: number;
    billing_grace_days: number;
  };
}

export interface AuthResponse {
  access_token: string;
  token_type: "bearer";
  principal: Principal;
  buyer?: {
    id: string;
    email: string | null;
    phone_e164: string | null;
    whatsapp_number: string | null;
    display_name: string | null;
  };
  mediator?: {
    id: string;
    name: string;
    invite_code: string;
    rate_paise_per_deal: number;
    billing_grace_days: number;
    lock_state: LockState;
  };
  redirect_to?: string;
}

export interface AuthConfig {
  google_oauth_enabled: boolean;
  google_oauth_configured: boolean;
  google_client_id: string;
  google_redirect_uri: string;
  google_dev_mode: boolean;
  google_dev_email: string | null;
  email_otp_enabled: boolean;
  sms_otp_enabled: boolean;
  otp_dev_mode: boolean;
}

export interface Campaign {
  id: string;
  mediator_id: string;
  title: string;
  platform: string;
  review_type: string;
  mrp_paise: number;
  user_less_paise: number;
  refund_paise: number;
  return_window_days: number;
  product_link: string | null;
  review_min_days: number | null;
  review_max_days: number | null;
  refund_timeline: string | null;
  total_slots: number;
  remaining_slots: number;
  rules_text: string | null;
  custom_fields?: CustomFieldDef[];
  proof_requirements?: ProofRequirements;
  is_active: boolean;
  created_at: string;
}

export interface BuyerCampaign extends Campaign {
  mediator_name: string;
  mediator_slug: string;
}

export interface MediatorCampaign extends Campaign {
  seller_id: string;
  seller_name: string;
  pending_slot_requests: number;
}

export interface SlotRequest {
  id: string;
  campaign_id: string;
  mediator_id: string;
  buyer_id: string;
  status: "pending" | "approved" | "rejected" | "expired";
  reviewer_name: string | null;
  note: string | null;
  decided_by_user_id: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface MediatorSlotRequest extends SlotRequest {
  campaign_title: string;
  platform: string;
  refund_paise: number;
  remaining_slots: number;
  buyer_name: string | null;
  buyer_phone: string;
  order_id: string | null;
  order_status: OrderStatus | null;
  order_version: number | null;
}

export interface Order {
  id: string;
  mediator_id: string;
  mediator_name?: string;
  campaign_id: string;
  campaign_title?: string;
  platform?: string;
  review_type?: string;
  product_link?: string | null;
  review_min_days?: number | null;
  review_max_days?: number | null;
  refund_timeline?: string | null;
  seller_id?: string;
  seller_name?: string;
  buyer_id?: string;
  buyer_name?: string;
  buyer_phone?: string;
  slot_request_id?: string | null;
  marketplace_order_id: string | null;
  normalized_order_id: string | null;
  reviewer_name: string | null;
  paid_amount_paise: number;
  expected_refund_paise: number;
  ordered_at: string | null;
  delivered_at: string | null;
  is_delivered?: boolean;
  return_due_at: string | null;
  upi_id: string | null;
  whatsapp_number: string | null;
  custom_field_values?: Record<string, string> | null;
  custom_fields?: CustomFieldDef[];
  proof_requirements?: ProofRequirements;
  status: OrderStatus;
  paid_at: string | null;
  payout_method: string | null;
  payout_ref: string | null;
  notes?: string | null;
  version: number;
  created_at: string;
  updated_at?: string;
  pending_proof_count?: number;
  pending_stages?: ProofStage[];
  dedup?: DedupFlags;
  proofs?: Proof[];
  appeals?: Appeal[];
}

export interface OrderSummary {
  order_count: number;
  total_paid_paise: number;
  pending_refund_paise: number;
  received_paise: number;
}

export interface BuyerOrdersResponse {
  orders: Order[];
  summary: OrderSummary;
}

export interface Proof {
  id: string;
  order_id: string;
  stage: ProofStage;
  mime_type: string;
  size_bytes: number;
  sha256_hex: string;
  verified_status: ProofVerifiedStatus;
  reviewer_note: string | null;
  review_url?: string | null;
  uploaded_at: string;
  preview_url: string | null;
  object_key?: string;
}

export interface Appeal {
  id: string;
  order_id: string;
  mediator_id?: string;
  buyer_id?: string;
  reason: string;
  status: "open" | "under_review" | "resolved" | "rejected";
  resolution_note: string | null;
  prior_order_status?: OrderStatus | null;
  created_at: string;
  resolved_at: string | null;
  buyer_name?: string | null;
  buyer_phone?: string | null;
  marketplace_order_id?: string | null;
  order_status?: OrderStatus;
  order_version?: number;
}

export interface FollowupItem {
  order_id: string;
  marketplace_order_id: string | null;
  normalized_order_id: string | null;
  buyer_display_name: string | null;
  buyer_phone: string;
  whatsapp_number: string | null;
  reviewer_name: string | null;
  campaign_title: string;
  platform: string;
  seller_name: string;
  expected_refund_paise: number;
  return_due_at: string;
  days_overdue: number;
  status: OrderStatus;
  version: number;
  upi_id: string | null;
  missing_final_proof: boolean;
  missing_upi: boolean;
  message_template: string;
  wa_url: string | null;
}

export interface SheetImportRow {
  id: string;
  import_id?: string;
  row_index: number;
  raw_order_id: string | null;
  normalized_order_id: string | null;
  parsed_paid_date: string | null;
  parsed_amount_paise: number | null;
  parsed_upi_ref: string | null;
  match_status: MatchStatus;
  conflict_reason: string | null;
  applied_order_id?: string | null;
  force_override: boolean;
  order_id?: string;
  order_status?: OrderStatus;
  marketplace_order_id?: string | null;
  expected_amount_paise?: number;
}

export interface SheetImport {
  import_id: string;
  filename: string;
  source_type: "csv" | "gsheet_export";
  seller_id: string | null;
  status: "dry_run" | "applied" | "failed";
  total_rows: number;
  matched_rows: number;
  conflict_rows: number;
  applied_rows: number;
  conflict_summary?: Record<string, number>;
  rows?: SheetImportRow[];
  created_at?: string;
  applied_at?: string | null;
}

export interface ApplyImportResponse {
  import_id: string;
  status: "applied";
  filename: string;
  total_rows: number;
  matched_rows: number;
  conflict_rows: number;
  applied_rows: number;
  skipped_rows: number;
  applied_at: string;
  results: Array<{
    row_id: string;
    row_index: number;
    normalized_order_id: string | null;
    match_status: MatchStatus;
    outcome: "applied" | "skipped";
    reason?: string;
    order_id?: string;
    paid_at?: string;
    payout_ref?: string;
    force_override?: boolean;
  }>;
}

export interface BillingPeriod {
  id: string;
  mediator_id: string;
  mediator_name?: string;
  period_start: string;
  period_end: string;
  rate_paise_per_deal: number;
  completed_deal_count: number;
  amount_paise: number;
  status: "draft" | "invoiced" | "paid" | "grace_warning" | "soft_locked" | "hard_locked";
  due_at: string | null;
  grace_until?: string | null;
  days_overdue?: number;
  in_grace?: boolean;
  paid_at: string | null;
  invoice_ref: string | null;
  created_at: string;
}

export interface BillingEntry {
  id: string;
  order_id: string;
  amount_paise: number;
  locked_at: string;
  marketplace_order_id: string | null;
  normalized_order_id: string | null;
  paid_at: string | null;
  order_status: OrderStatus;
}

export interface BillingSummary {
  mediator_id: string;
  mediator_name: string;
  unbilled_completed_deals: number;
  estimated_unbilled_paise: number;
  rate_paise_per_deal: number;
  lock_state: LockState;
  grace_days: number;
  open_invoices: BillingPeriod[];
  invoices: BillingPeriod[];
  unbilled_entries: BillingEntry[];
  today: string;
}

export interface AdminMediator {
  id: string;
  name: string;
  slug: string;
  invite_code: string;
  owner_email: string | null;
  status: "active" | "suspended";
  rate_paise_per_deal: number;
  billing_grace_days: number;
  lock_state: LockState;
  created_at: string;
  unbilled_completed_deals: number;
  estimated_unbilled_paise: number;
  open_invoice_count: number;
  campaign_count: number;
  order_count: number;
  buyer_count: number;
}

export interface AuditLog {
  id: string;
  mediator_id: string | null;
  mediator_name?: string | null;
  actor_type: "buyer" | "mediator_user" | "platform_admin" | "system";
  actor_id: string | null;
  entity_type: string;
  entity_id: string | null;
  action: string;
  source: string;
  before_json: unknown;
  after_json: unknown;
  created_at: string;
}

export interface AdminOverview {
  mediators_total: number;
  mediators_active: number;
  mediators_locked: number;
  buyers_total: number;
  orders_total: number;
  orders_paid: number;
  unbilled_completed_deals: number;
  unbilled_amount_paise: number;
  open_invoice_count: number;
  open_invoice_amount_paise: number;
  paid_invoice_amount_paise: number;
  collision_alert_count: number;
  recent_audit: AuditLog[];
}

export interface CollisionAlert {
  alert_ref: string;
  alert_type: "order_id_collision" | "proof_hash_collision";
  tenant_count_bucket: "2" | "2+" | "3";
  match_count_bucket: "2+";
  first_seen: string;
}

export interface AdminBillingResponse {
  periods: BillingPeriod[];
  summary: {
    total_invoiced_paise: number;
    total_paid_paise: number;
    outstanding_paise: number;
    unbilled_completed_deals: number;
    unbilled_amount_paise: number;
  };
}

export interface InvitePreview {
  mediator: { id: string; name: string; slug: string; invite_code: string };
  campaigns: Campaign[];
  active_campaign_count: number;
}
