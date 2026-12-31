"use client";

import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import type { SheetImportRow } from "@contracts/types";
import { formatPaise } from "@/lib/format";
import StatusPill from "./StatusPill";

const STATUS_ORDER = [
  "matched",
  "amount_mismatch",
  "unknown_order",
  "already_paid",
  "duplicate_in_file",
  "invalid_date",
  "formula_injection",
] as const;

export default function DiffTable({
  rows,
  selectedForceIds,
  onToggleForce,
  loading = false,
  error = null,
  applied = false,
}: {
  rows: SheetImportRow[];
  selectedForceIds: Set<string>;
  onToggleForce: (rowId: string) => void;
  loading?: boolean;
  error?: string | null;
  applied?: boolean;
}) {
  const counts = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.match_status] = (acc[r.match_status] || 0) + 1;
    return acc;
  }, {});
  const formulaCount = counts.formula_injection || 0;
  const pinnedConflicts = rows.filter((r) => r.match_status !== "matched");

  return (
    <div className="space-y-3">
      {error ? (
        <div className="error-banner" role="alert">
          <AlertTriangle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {!loading && formulaCount > 0 ? (
        <div className="error-banner" role="alert" data-testid="formula-warning">
          <ShieldAlert size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <div>
            <div className="font-semibold">Formula-injection payloads detected in {formulaCount} row{formulaCount === 1 ? "" : "s"}.</div>
            <div className="mt-0.5 text-xs opacity-90">
              Cells beginning with =, +, -, @, tab, or carriage return are quarantined and can never be applied, even with force override.
            </div>
          </div>
        </div>
      ) : null}

      {!loading && pinnedConflicts.length > 0 && formulaCount === 0 ? (
        <div className="info-banner" role="status">
          <AlertTriangle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>
            <span className="font-semibold">{pinnedConflicts.length}</span> conflict row{pinnedConflicts.length === 1 ? "" : "s"} require review before applying.
            {counts.amount_mismatch ? " Amount mismatches can be force-applied individually." : ""}
          </span>
        </div>
      ) : null}

      {!loading && rows.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {STATUS_ORDER.filter((s) => counts[s]).map((s) => (
            <span key={s} className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-2 py-1 shadow-[2px_2px_0_var(--ink)]">
              <StatusPill status={s} dot={false} />
              <span className="font-mono text-xs font-bold tabular-nums text-[var(--ink-secondary)]">{counts[s]}</span>
            </span>
          ))}
        </div>
      ) : null}

      <div className="hairline-card overflow-x-auto">
        <table className="tabular-nums" aria-label="Import diff preview">
          <thead>
            <tr className="border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)]">
              {["#", "Order ID", "Paid date", "Amount", "UPI ref", "Status", "Conflict / reason", "Action"].map((h, i) => (
                <th key={h} scope="col" className={`whitespace-nowrap px-3.5 py-3 text-left text-2xs font-extrabold uppercase tracking-[0.09em] text-[var(--ink-secondary)] ${i === 3 ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="h-12 border-b border-[var(--ink)]/10 last:border-b-0">
                    {Array.from({ length: 8 }).map((__, ci) => (
                      <td key={ci} className="px-3.5 py-2.5">
                        <div className="skeleton" style={{ width: `${45 + ((i * 13 + ci * 19) % 45)}%` }} />
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((row) => {
                  const canForce = row.match_status === "amount_mismatch" && !applied;
                  const checked = selectedForceIds.has(row.id) || row.force_override;
                  return (
                    <tr key={row.id || row.row_index} className="h-12 border-b border-[var(--ink)]/10 last:border-b-0 hover:bg-[#fffdf5]">
                      <td className="px-3.5 py-2.5 font-mono text-xs font-semibold tabular-nums text-[var(--ink-muted)]">{row.row_index}</td>
                      <td className="max-w-[220px] px-3.5 py-2.5">
                        <div className="truncate font-mono text-xs font-semibold tabular-nums text-[var(--ink)]" title={row.raw_order_id || ""}>
                          {row.raw_order_id || "—"}
                        </div>
                        {row.normalized_order_id && row.normalized_order_id !== row.raw_order_id ? (
                          <div className="truncate font-mono text-2xs tabular-nums text-[var(--ink-muted)]">→ {row.normalized_order_id}</div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 font-mono text-xs font-semibold tabular-nums text-[var(--ink-secondary)]">{row.parsed_paid_date || "—"}</td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                        {row.parsed_amount_paise !== null && row.parsed_amount_paise !== undefined ? formatPaise(row.parsed_amount_paise) : "—"}
                        {row.match_status === "amount_mismatch" && row.expected_amount_paise !== undefined ? (
                          <div className="text-2xs font-medium text-[var(--ink-muted)]">expected {formatPaise(row.expected_amount_paise)}</div>
                        ) : null}
                      </td>
                      <td className="max-w-[160px] truncate px-3.5 py-2.5 font-mono text-xs tabular-nums text-[var(--ink-secondary)]" title={row.parsed_upi_ref || ""}>
                        {row.parsed_upi_ref || "—"}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <StatusPill status={row.match_status} />
                      </td>
                      <td className="max-w-[280px] px-3.5 py-2.5 text-xs font-medium text-[var(--ink-secondary)]">
                        <span className="line-clamp-2" title={row.conflict_reason || ""}>
                          {row.conflict_reason || (row.match_status === "matched" ? "Ready to mark PAID" : "—")}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold">
                        {applied ? (
                          row.applied_order_id ? (
                            <span className="inline-flex items-center gap-1 text-[var(--status-paid)]">
                              <CheckCircle2 size={13} strokeWidth={2.2} /> Applied
                            </span>
                          ) : (
                            <span className="text-[var(--ink-muted)]">Skipped</span>
                          )
                        ) : row.match_status === "matched" ? (
                          <span className="inline-flex items-center gap-1 text-[var(--status-paid)]">
                            <CheckCircle2 size={13} strokeWidth={2.2} /> Will apply
                          </span>
                        ) : canForce ? (
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--status-pending)]">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onToggleForce(row.id)}
                              aria-label={`Force override row ${row.row_index}`}
                            />
                            Force override
                          </label>
                        ) : (
                          <span className="text-[var(--ink-muted)]">Skipped</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
            {!loading && rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-sm font-semibold text-[var(--ink-muted)]">
                  Run a dry-run to inspect the diff before applying anything.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
