"use client";

import { useState, type FormEvent } from "react";
import { AlertCircle, EyeOff, Filter, Fingerprint, ShieldAlert } from "lucide-react";
import type { AuditLog, CollisionAlert } from "@contracts/types";
import { adminApi } from "@/lib/api";
import { formatDateTime, shortId } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import SlideDrawer from "@/components/ui/SlideDrawer";
import StatusPill from "@/components/ui/StatusPill";

const ENTITY_TYPES = ["order", "mediator", "campaign", "slot_request", "sheet_import", "billing_period", "system"];

export default function AdminAlertsPage() {
  const [actionInput, setActionInput] = useState("");
  const [entityInput, setEntityInput] = useState("");
  const [mediatorInput, setMediatorInput] = useState("");
  const [filters, setFilters] = useState({ action: "", entity: "", mediator: "" });
  const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null);

  const { data, loading, error, reload } = useAsync(
    () =>
      Promise.all([
        adminApi.alerts(),
        adminApi.mediators(),
        adminApi.auditLogs({
          action: filters.action || undefined,
          entity_type: filters.entity || undefined,
          mediator_id: filters.mediator || undefined,
          limit: 300,
        }),
      ]).then(([a, m, l]) => ({ alerts: a.alerts, mediators: m.mediators, logs: l.audit_logs })),
    [filters.action, filters.entity, filters.mediator],
  );

  const applyFilters = (e: FormEvent) => {
    e.preventDefault();
    setFilters({ action: actionInput.trim(), entity: entityInput, mediator: mediatorInput });
  };

  const resetFilters = () => {
    setActionInput("");
    setEntityInput("");
    setMediatorInput("");
    setFilters({ action: "", entity: "", mediator: "" });
  };

  const alertColumns: LedgerColumn<CollisionAlert>[] = [
    { key: "ref", header: "Alert ref", sortValue: (a) => a.alert_ref, render: (a) => <span className="font-mono text-xs tabular-nums">{a.alert_ref}</span> },
    {
      key: "type",
      header: "Type",
      sortValue: (a) => a.alert_type,
      render: (a) => (
        <span className="inline-flex items-center gap-1.5 text-[13px]">
          {a.alert_type === "proof_hash_collision" ? <Fingerprint size={13} strokeWidth={1.5} className="text-[var(--status-danger)]" /> : <ShieldAlert size={13} strokeWidth={1.5} className="text-[var(--status-danger)]" />}
          {a.alert_type === "proof_hash_collision" ? "Proof hash collision" : "Order ID collision"}
        </span>
      ),
    },
    { key: "tenants", header: "Tenants involved", align: "right", render: (a) => <span className="font-mono text-xs tabular-nums">{a.tenant_count_bucket}</span> },
    { key: "bucket", header: "Match bucket", align: "right", render: (a) => <span className="font-mono text-xs tabular-nums">{a.match_count_bucket}</span> },
    { key: "first_seen", header: "First seen", sortValue: (a) => a.first_seen, render: (a) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDateTime(a.first_seen)}</span> },
  ];

  const auditColumns: LedgerColumn<AuditLog>[] = [
    {
      key: "time",
      header: "Time",
      sortValue: (a) => a.created_at,
      render: (a) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDateTime(a.created_at)}</span>,
    },
    {
      key: "mediator",
      header: "Mediator",
      sortValue: (a) => a.mediator_name || "",
      render: (a) => <span className="text-xs text-[var(--ink-secondary)]">{a.mediator_name || "Platform"}</span>,
    },
    {
      key: "action",
      header: "Action",
      sortValue: (a) => a.action,
      render: (a) => <span className="font-mono text-xs tabular-nums">{a.action}</span>,
    },
    {
      key: "entity",
      header: "Entity",
      sortValue: (a) => a.entity_type,
      render: (a) => (
        <span className="text-xs text-[var(--ink-secondary)]">
          {a.entity_type} <span className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{shortId(a.entity_id)}</span>
        </span>
      ),
    },
    {
      key: "actor",
      header: "Actor",
      render: (a) => (
        <div>
          <div className="text-xs text-[var(--ink-secondary)]">{a.actor_type}</div>
          <div className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{shortId(a.actor_id)}</div>
        </div>
      ),
    },
    { key: "source", header: "Source", sortValue: (a) => a.source, render: (a) => <span className="font-mono text-2xs uppercase tabular-nums text-[var(--ink-muted)]">{a.source}</span> },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Collision alerts & audit log</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
            Cross-mediator duplicate order IDs and identical proof hashes are aggregated into anonymized alerts. No competitor names, buyer PII, order IDs, or hashes are exposed.
          </p>
        </div>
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

      <section className="mt-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight">Anonymized collision alerts</h2>
          <span className="inline-flex items-center gap-1.5 rounded border border-[var(--hairline)] bg-[var(--surface)] px-2 py-1 text-2xs text-[var(--ink-secondary)]">
            <EyeOff size={12} strokeWidth={1.5} /> Aggregated only · {data?.alerts.length ?? 0} alert{data?.alerts.length === 1 ? "" : "s"}
          </span>
        </div>
        <LedgerTable
          columns={alertColumns}
          rows={data?.alerts || []}
          rowKey={(a) => a.alert_ref}
          loading={loading}
          error={null}
          searchable
          searchPlaceholder="Search alert ref or type…"
          searchText={(a) => [a.alert_ref, a.alert_type, a.tenant_count_bucket].join(" ")}
          emptyTitle="No cross-mediator collisions detected"
          emptyHint="Alerts appear when the same normalized order ID or proof SHA-256 appears in more than one mediator workspace."
          skeletonRows={3}
          ariaLabel="Collision alerts"
        />
      </section>

      <section className="mt-6">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight">Audit log viewer</h2>
          <span className="text-xs text-[var(--ink-muted)]">Append-only. Click any row to inspect before/after JSON.</span>
        </div>
        <form onSubmit={applyFilters} className="hairline-card mb-3 flex flex-wrap items-end gap-2 p-3">
          <div className="min-w-[160px] flex-1">
            <label htmlFor="af-action" className="eyebrow mb-1 block">
              Action contains exact match
            </label>
            <input id="af-action" data-testid="audit-filter-action" value={actionInput} onChange={(e) => setActionInput(e.target.value)} placeholder="e.g. LOCK_STATE_CHANGED" className="w-full font-mono text-xs" />
          </div>
          <div>
            <label htmlFor="af-entity" className="eyebrow mb-1 block">
              Entity type
            </label>
            <select id="af-entity" data-testid="audit-filter-entity" value={entityInput} onChange={(e) => setEntityInput(e.target.value)}>
              <option value="">All entities</option>
              {ENTITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="af-mediator" className="eyebrow mb-1 block">
              Mediator
            </label>
            <select id="af-mediator" data-testid="audit-filter-mediator" value={mediatorInput} onChange={(e) => setMediatorInput(e.target.value)}>
              <option value="">All mediators</option>
              {(data?.mediators || []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn-primary" data-testid="audit-filter-apply">
            <Filter size={13} strokeWidth={1.5} /> Apply
          </button>
          <button type="button" className="btn btn-ghost" onClick={resetFilters}>
            Reset
          </button>
        </form>
        <LedgerTable
          columns={auditColumns}
          rows={data?.logs || []}
          rowKey={(a) => a.id}
          loading={loading}
          error={null}
          searchable={false}
          onRowClick={(a) => setSelectedLog(a)}
          emptyTitle="No audit entries match"
          emptyHint="Clear the filters to see the full append-only trail."
          skeletonRows={6}
          initialSort={{ key: "time", dir: "desc" }}
          ariaLabel="Audit logs"
        />
      </section>

      <SlideDrawer
        open={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        title="Audit entry"
        subtitle={selectedLog ? `${selectedLog.action} · ${formatDateTime(selectedLog.created_at)}` : undefined}
        width={560}
      >
        {selectedLog ? (
          <div className="space-y-4 text-xs">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
              <div>
                <dt className="eyebrow">Entry ID</dt>
                <dd className="mt-0.5 break-all font-mono tabular-nums">{selectedLog.id}</dd>
              </div>
              <div>
                <dt className="eyebrow">Mediator</dt>
                <dd className="mt-0.5">{selectedLog.mediator_name || "Platform"} <span className="font-mono text-2xs text-[var(--ink-muted)]">{shortId(selectedLog.mediator_id)}</span></dd>
              </div>
              <div>
                <dt className="eyebrow">Actor</dt>
                <dd className="mt-0.5">{selectedLog.actor_type} <span className="font-mono text-2xs text-[var(--ink-muted)]">{shortId(selectedLog.actor_id)}</span></dd>
              </div>
              <div>
                <dt className="eyebrow">Entity</dt>
                <dd className="mt-0.5">{selectedLog.entity_type} <span className="font-mono text-2xs text-[var(--ink-muted)]">{shortId(selectedLog.entity_id)}</span></dd>
              </div>
              <div>
                <dt className="eyebrow">Source</dt>
                <dd className="mt-0.5 font-mono uppercase tabular-nums">{selectedLog.source}</dd>
              </div>
              <div>
                <dt className="eyebrow">Action</dt>
                <dd className="mt-0.5 font-mono tabular-nums">{selectedLog.action}</dd>
              </div>
            </dl>
            <div>
              <div className="eyebrow mb-1.5">Before</div>
              <pre className="max-h-64 overflow-auto rounded border border-[var(--hairline)] bg-[var(--canvas)] p-3 font-mono text-2xs leading-5 tabular-nums text-[var(--ink-secondary)]">
                {selectedLog.before_json ? JSON.stringify(selectedLog.before_json, null, 2) : "null"}
              </pre>
            </div>
            <div>
              <div className="eyebrow mb-1.5">After</div>
              <pre className="max-h-64 overflow-auto rounded border border-[var(--hairline)] bg-[var(--canvas)] p-3 font-mono text-2xs leading-5 tabular-nums text-[var(--ink-secondary)]">
                {selectedLog.after_json ? JSON.stringify(selectedLog.after_json, null, 2) : "null"}
              </pre>
            </div>
          </div>
        ) : null}
      </SlideDrawer>
    </div>
  );
}
