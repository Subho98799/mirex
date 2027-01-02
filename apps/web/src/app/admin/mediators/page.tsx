"use client";

import { useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Loader2, Lock, Plus, Settings2, Unlock } from "lucide-react";
import type { AdminMediator, LockState } from "@contracts/types";
import { adminApi, errorMessage } from "@/lib/api";
import { formatPaise, paiseToInput, rupeesToPaise } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import SlideDrawer from "@/components/ui/SlideDrawer";
import StatusPill from "@/components/ui/StatusPill";

const LOCK_ACTIONS: Array<{ state: LockState; label: string; testId: string }> = [
  { state: "grace_warning", label: "Grace warn", testId: "grace_warning" },
  { state: "soft_locked", label: "Soft lock", testId: "soft_locked" },
  { state: "hard_locked", label: "Hard lock", testId: "hard_locked" },
];

export default function AdminMediatorsPage() {
  const { data, loading, error, reload } = useAsync(() => adminApi.mediators(), []);
  const [lockBusy, setLockBusy] = useState<string | null>(null);
  const [lockError, setLockError] = useState<string | null>(null);
  const [lockSuccess, setLockSuccess] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [rate, setRate] = useState("4");
  const [grace, setGrace] = useState("7");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [editing, setEditing] = useState<AdminMediator | null>(null);
  const [editRate, setEditRate] = useState("");
  const [editGrace, setEditGrace] = useState("");
  const [editStatus, setEditStatus] = useState<"active" | "suspended">("active");
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const setLock = async (m: AdminMediator, state: LockState) => {
    setLockBusy(`${m.id}:${state}`);
    setLockError(null);
    setLockSuccess(null);
    try {
      await adminApi.setLockState(m.id, state, state === "none" ? "Unlocked from admin console" : `Manual ${state} from admin console`);
      setLockSuccess(`${m.name}: lock state set to ${state.replaceAll("_", " ")}.`);
      reload();
    } catch (err) {
      setLockError(errorMessage(err));
    } finally {
      setLockBusy(null);
    }
  };

  const openCreate = () => {
    setName("");
    setSlug("");
    setInviteCode("");
    setOwnerEmail("");
    setOwnerPassword("");
    setRate("4");
    setGrace("7");
    setCreateError(null);
    setCreateOpen(true);
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setCreateBusy(true);
    setCreateError(null);
    try {
      await adminApi.createMediator({
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        invite_code: inviteCode.trim(),
        owner_email: ownerEmail.trim(),
        owner_password: ownerPassword,
        rate_paise_per_deal: rupeesToPaise(rate),
        billing_grace_days: Number(grace) || 7,
      });
      setCreateOpen(false);
      reload();
    } catch (err) {
      setCreateError(errorMessage(err));
    } finally {
      setCreateBusy(false);
    }
  };

  const openEdit = (m: AdminMediator) => {
    setEditing(m);
    setEditRate(paiseToInput(m.rate_paise_per_deal));
    setEditGrace(String(m.billing_grace_days));
    setEditStatus(m.status);
    setEditError(null);
  };

  const saveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEditBusy(true);
    setEditError(null);
    try {
      await adminApi.patchMediator(editing.id, {
        rate_paise_per_deal: rupeesToPaise(editRate),
        billing_grace_days: Number(editGrace) || 0,
        status: editStatus,
      });
      setEditing(null);
      reload();
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setEditBusy(false);
    }
  };

  const columns: LedgerColumn<AdminMediator>[] = [
    {
      key: "mediator",
      header: "Mediator",
      sortValue: (m) => m.name,
      render: (m) => (
        <div>
          <div className="text-[13px] font-medium">{m.name}</div>
          <div className="flex flex-wrap items-center gap-x-2 font-mono text-2xs tabular-nums text-[var(--ink-muted)]">
            <span>{m.slug}</span>
            <span>· invite {m.invite_code}</span>
          </div>
          {m.owner_email ? (
            <div className="truncate text-2xs text-[var(--ink-muted)]" data-testid={`mediator-owner-email-${m.slug}`}>{m.owner_email}</div>
          ) : null}
        </div>
      ),
    },
    { key: "status", header: "Status", sortValue: (m) => m.status, render: (m) => <StatusPill status={m.status} /> },
    { key: "rate", header: "Rate / deal", align: "right", sortValue: (m) => m.rate_paise_per_deal, render: (m) => <span className="font-mono text-[13px] tabular-nums">{formatPaise(m.rate_paise_per_deal)}</span> },
    { key: "grace", header: "Grace", align: "right", sortValue: (m) => m.billing_grace_days, render: (m) => <span className="font-mono text-xs tabular-nums">{m.billing_grace_days}d</span> },
    {
      key: "unbilled",
      header: "Unbilled",
      align: "right",
      sortValue: (m) => m.unbilled_completed_deals,
      render: (m) => (
        <div>
          <div className="font-mono text-[13px] tabular-nums text-[var(--accent)]">{m.unbilled_completed_deals}</div>
          <div className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{formatPaise(m.estimated_unbilled_paise)}</div>
        </div>
      ),
    },
    { key: "invoices", header: "Open inv.", align: "right", sortValue: (m) => m.open_invoice_count, render: (m) => <span className="font-mono text-xs tabular-nums">{m.open_invoice_count}</span> },
    { key: "lock", header: "Lock state", sortValue: (m) => m.lock_state, render: (m) => <StatusPill status={m.lock_state} /> },
    {
      key: "actions",
      header: "Controls",
      align: "right",
      render: (m) => (
        <div className="flex flex-wrap items-center justify-end gap-1">
          {LOCK_ACTIONS.map((a) => (
            <button
              key={a.state}
              type="button"
              className={`btn btn-sm ${a.state === "grace_warning" ? "" : "btn-danger"}`}
              disabled={lockBusy === `${m.id}:${a.state}` || m.lock_state === a.state}
              onClick={() => void setLock(m, a.state)}
              data-testid={`lock-${a.testId}-${m.slug}`}
              title={a.label}
            >
              {lockBusy === `${m.id}:${a.state}` ? <Loader2 size={11} strokeWidth={1.5} className="animate-spin" /> : <Lock size={11} strokeWidth={1.5} />}
              {a.label}
            </button>
          ))}
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={lockBusy === `${m.id}:none` || m.lock_state === "none"}
            onClick={() => void setLock(m, "none")}
            data-testid={`lock-none-${m.slug}`}
          >
            {lockBusy === `${m.id}:none` ? <Loader2 size={11} strokeWidth={1.5} className="animate-spin" /> : <Unlock size={11} strokeWidth={1.5} />}
            Unlock
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => openEdit(m)} data-testid={`edit-mediator-${m.slug}`} aria-label={`Edit ${m.name}`}>
            <Settings2 size={12} strokeWidth={1.5} />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Mediators</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">Provision tenants, edit per-deal INR rates and grace windows, and enforce grace → soft → hard locks with an audit trail.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openCreate} data-testid="admin-create-mediator-button">
          <Plus size={14} strokeWidth={1.5} /> Provision mediator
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
      {lockError ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{lockError}</span>
        </div>
      ) : null}
      {lockSuccess ? (
        <div className="success-banner mt-4" role="status">
          <CheckCircle2 size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{lockSuccess}</span>
        </div>
      ) : null}

      <div className="mt-4">
        <LedgerTable
          columns={columns}
          rows={data?.mediators || []}
          rowKey={(m) => m.id}
          loading={loading}
          error={null}
          searchPlaceholder="Search mediator, slug, invite code…"
          searchText={(m) => [m.name, m.slug, m.invite_code, m.owner_email, m.lock_state, m.status].filter(Boolean).join(" ")}
          emptyTitle="No mediators provisioned"
          emptyHint="Provision the first mediator tenant to issue an invite code and owner login."
          skeletonRows={3}
          ariaLabel="Mediators"
        />
      </div>

      <SlideDrawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Provision mediator"
        subtitle="Creates the tenant and its owner account."
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="new-mediator-form" className="btn btn-primary" disabled={createBusy} data-testid="new-mediator-submit">
              {createBusy ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
              {createBusy ? "Provisioning…" : "Create mediator"}
            </button>
          </div>
        }
      >
        <form id="new-mediator-form" onSubmit={create} className="space-y-4">
          {createError ? (
            <div className="error-banner" role="alert">
              <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <span>{createError}</span>
            </div>
          ) : null}
          <div>
            <label htmlFor="nm-name" className="eyebrow mb-1.5 block">
              Mediator name
            </label>
            <input id="nm-name" data-testid="new-mediator-name" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} className="w-full" placeholder="e.g. Lumen Commerce" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="nm-slug" className="eyebrow mb-1.5 block">
                Slug
              </label>
              <input id="nm-slug" data-testid="new-mediator-slug" required pattern="[a-z0-9][a-z0-9-]*" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} className="w-full font-mono" placeholder="lumen" />
            </div>
            <div>
              <label htmlFor="nm-invite" className="eyebrow mb-1.5 block">
                Invite code
              </label>
              <input id="nm-invite" data-testid="new-mediator-invite" required minLength={4} value={inviteCode} onChange={(e) => setInviteCode(e.target.value.toUpperCase())} className="w-full font-mono uppercase tabular-nums" placeholder="LUMEN25" />
            </div>
          </div>
          <div>
            <label htmlFor="nm-email" className="eyebrow mb-1.5 block">
              Owner email
            </label>
            <input id="nm-email" data-testid="new-mediator-email" type="email" required value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} className="w-full" placeholder="owner@lumen.test" />
          </div>
          <div>
            <label htmlFor="nm-password" className="eyebrow mb-1.5 block">
              Owner password (min 8 chars)
            </label>
            <input id="nm-password" data-testid="new-mediator-password" type="password" required minLength={8} value={ownerPassword} onChange={(e) => setOwnerPassword(e.target.value)} className="w-full" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="nm-rate" className="eyebrow mb-1.5 block">
                Rate per deal (₹)
              </label>
              <input id="nm-rate" data-testid="new-mediator-rate" inputMode="decimal" required value={rate} onChange={(e) => setRate(e.target.value)} className="w-full font-mono tabular-nums" />
            </div>
            <div>
              <label htmlFor="nm-grace" className="eyebrow mb-1.5 block">
                Grace days
              </label>
              <input id="nm-grace" data-testid="new-mediator-grace" type="number" min={0} max={365} required value={grace} onChange={(e) => setGrace(e.target.value)} className="w-full font-mono tabular-nums" />
            </div>
          </div>
        </form>
      </SlideDrawer>

      <SlideDrawer
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Edit mediator"
        subtitle={editing?.name}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="btn" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button type="submit" form="edit-mediator-form" className="btn btn-primary" disabled={editBusy} data-testid="edit-save">
              {editBusy ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : null}
              {editBusy ? "Saving…" : "Save changes"}
            </button>
          </div>
        }
      >
        {editing ? (
          <form id="edit-mediator-form" onSubmit={saveEdit} className="space-y-4">
            {editError ? (
              <div className="error-banner" role="alert">
                <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <span>{editError}</span>
              </div>
            ) : null}
            <div>
              <label htmlFor="em-rate" className="eyebrow mb-1.5 block">
                Rate per verified deal (₹)
              </label>
              <input id="em-rate" data-testid="edit-rate" inputMode="decimal" required value={editRate} onChange={(e) => setEditRate(e.target.value)} className="w-full font-mono tabular-nums" />
              <p className="mt-1 text-xs text-[var(--ink-muted)]">Applies to deals completed after the change; existing ledger entries keep their locked amount.</p>
            </div>
            <div>
              <label htmlFor="em-grace" className="eyebrow mb-1.5 block">
                Billing grace days
              </label>
              <input id="em-grace" data-testid="edit-grace" type="number" min={0} max={365} required value={editGrace} onChange={(e) => setEditGrace(e.target.value)} className="w-full font-mono tabular-nums" />
            </div>
            <div>
              <label htmlFor="em-status" className="eyebrow mb-1.5 block">
                Workspace status
              </label>
              <select id="em-status" data-testid="edit-status" value={editStatus} onChange={(e) => setEditStatus(e.target.value as "active" | "suspended")} className="w-full">
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
              <p className="mt-1 text-xs text-[var(--ink-muted)]">Suspending immediately blocks staff sessions and hides the tenant from buyers.</p>
            </div>
          </form>
        ) : null}
      </SlideDrawer>
    </div>
  );
}
