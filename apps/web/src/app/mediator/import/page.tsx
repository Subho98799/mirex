"use client";

import { useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import type { ApplyImportResponse, SheetImport } from "@contracts/types";
import { errorMessage, mediatorApi } from "@/lib/api";
import { formatDateTime, formatPaise } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import { useMediator } from "@/components/MediatorContext";
import DiffTable from "@/components/ui/DiffTable";
import LedgerTable, { type LedgerColumn } from "@/components/ui/LedgerTable";
import MetricStrip from "@/components/ui/MetricStrip";
import StatusPill from "@/components/ui/StatusPill";

const DEMO_CSV_TEXT = `order_id,paid_date,amount,upi_ref
AMZ-1002,2026-12-20,1500.00,UTR-DEMO-1002
FLK-2003,2026-12-20,1200.00,UTR-DEMO-2003
FLK-2001,2026-12-20,1500.00,UTR-DEMO-2001
NYK-3005,2026-12-20,1100.00,UTR-DEMO-3005
AMZ-9999,2026-12-20,500.00,UTR-DEMO-9999
AMZ-1002,2026-12-20,1500.00,UTR-DEMO-DUP
AMZ-7777,2099-01-01,500.00,UTR-DEMO-FUTURE
"=HYPERLINK(""http://evil.example"")",2026-12-20,500.00,=CMD()`;

export default function MediatorImportPage() {
  const { summary, refresh } = useMediator();
  const hardLocked = summary?.lock_state === "hard_locked";

  const { data: meta, loading: metaLoading, error: metaError, reload: reloadMeta } = useAsync(
    () => Promise.all([mediatorApi.sellers(), mediatorApi.imports()]).then(([s, i]) => ({ sellers: s.sellers, imports: i.imports })),
    [],
  );

  const [mode, setMode] = useState<"file" | "paste">("file");
  const [file, setFile] = useState<File | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [sellerId, setSellerId] = useState("");
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [diff, setDiff] = useState<SheetImport | null>(null);
  const [forceIds, setForceIds] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applyResult, setApplyResult] = useState<ApplyImportResponse | null>(null);

  const applied = diff?.status === "applied" || Boolean(applyResult);
  const selectedForceCount = forceIds.size;
  const applyableCount = diff ? diff.matched_rows + selectedForceCount : 0;

  const runDryRun = async () => {
    setRunError(null);
    setApplyError(null);
    setApplyResult(null);
    if (mode === "file" && !file) {
      setRunError("Choose a CSV or TSV file first.");
      return;
    }
    if (mode === "paste" && !pasteText.trim()) {
      setRunError("Paste sheet rows (including the header row) first.");
      return;
    }
    setRunning(true);
    try {
      const res = mode === "file" && file ? await mediatorApi.dryRunImportFile(file, sellerId || undefined) : await mediatorApi.dryRunImportText(pasteText, "pasted-rows.csv", sellerId || undefined);
      setDiff(res);
      setForceIds(new Set());
      reloadMeta();
    } catch (err) {
      setRunError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const loadImport = async (importId: string) => {
    setRunError(null);
    setApplyError(null);
    setApplyResult(null);
    try {
      const res = await mediatorApi.importDetail(importId);
      setDiff(res.import);
      setForceIds(new Set());
    } catch (err) {
      setRunError(errorMessage(err));
    }
  };

  const toggleForce = (rowId: string) => {
    setForceIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const apply = async () => {
    if (!diff) return;
    setApplying(true);
    setApplyError(null);
    try {
      const res = await mediatorApi.applyImport(diff.import_id, Array.from(forceIds));
      setApplyResult(res);
      try {
        const detail = await mediatorApi.importDetail(diff.import_id);
        setDiff(detail.import);
      } catch {
        // keep the diff we have; apply result is authoritative
      }
      setForceIds(new Set());
      await refresh();
      reloadMeta();
    } catch (err) {
      setApplyError(errorMessage(err));
    } finally {
      setApplying(false);
    }
  };

  const historyColumns: LedgerColumn<SheetImport>[] = useMemo(
    () => [
      {
        key: "filename",
        header: "File",
        sortValue: (i) => i.filename,
        render: (i) => (
          <div>
            <div className="max-w-[220px] truncate text-[13px] font-medium">{i.filename}</div>
            <div className="font-mono text-2xs tabular-nums text-[var(--ink-muted)]">{i.import_id.slice(0, 8)}</div>
          </div>
        ),
      },
      { key: "status", header: "Status", sortValue: (i) => i.status, render: (i) => <StatusPill status={i.status} /> },
      {
        key: "counts",
        header: "Rows",
        align: "right",
        sortValue: (i) => i.total_rows,
        render: (i) => (
          <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">
            {i.total_rows} total · {i.matched_rows} matched · {i.conflict_rows} conflict · {i.applied_rows} applied
          </span>
        ),
      },
      {
        key: "created",
        header: "Created",
        sortValue: (i) => i.created_at || "",
        render: (i) => <span className="font-mono text-xs tabular-nums text-[var(--ink-secondary)]">{formatDateTime(i.created_at)}</span>,
      },
      {
        key: "action",
        header: "",
        align: "right",
        render: (i) => (
          <button type="button" className="btn btn-sm" onClick={() => void loadImport(i.import_id)} data-testid="import-history-load">
            {i.status === "applied" ? "View result" : "Load diff"}
          </button>
        ),
      },
    ],
    [],
  );

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Sheet-to-portal payout sync</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
            Strict two-step flow: dry-run diff and conflict inspection first, explicit apply second. Nothing is marked PAID until you confirm.
          </p>
        </div>
      </div>

      {metaError ? (
        <div className="error-banner mt-4" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          <span>{metaError}</span>
        </div>
      ) : null}

      <section className="hairline-card mt-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet size={15} strokeWidth={1.5} className="text-[var(--accent)]" />
            <h2 className="section-heading">Step 1 · Upload or paste payout sheet</h2>
          </div>
          <div className="flex gap-1" role="group" aria-label="Import source">
            <button type="button" className={`btn btn-sm ${mode === "file" ? "btn-primary" : "btn-ghost"}`} onClick={() => setMode("file")} aria-pressed={mode === "file"} data-testid="import-mode-file">
              CSV / TSV file
            </button>
            <button type="button" className={`btn btn-sm ${mode === "paste" ? "btn-primary" : "btn-ghost"}`} onClick={() => setMode("paste")} aria-pressed={mode === "paste"} data-testid="import-mode-paste">
              Paste rows
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_220px]">
          {mode === "file" ? (
            <div>
              <label htmlFor="import-file" className="eyebrow mb-1.5 block">
                Payout sheet file (.csv, .tsv, .xlsx — UTF-8, up to 1 MB / 2000 rows)
              </label>
              <input
                id="import-file"
                data-testid="import-file-input"
                type="file"
                accept=".csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="w-full file:mr-3 file:rounded file:border-0 file:bg-[var(--elevated)] file:px-3 file:py-1.5 file:text-xs file:text-[var(--ink)]"
              />
            </div>
          ) : (
            <div>
              <label htmlFor="import-paste" className="eyebrow mb-1.5 block">
                Paste CSV/TSV rows (include the header row)
              </label>
              <textarea
                id="import-paste"
                data-testid="import-paste-text"
                rows={5}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={"order_id,paid_date,amount,upi_ref\nAMZ-1002,2026-12-20,1500.00,UTR-DEMO-1002"}
                className="w-full resize-y font-mono text-xs tabular-nums"
              />
              <button type="button" className="btn btn-sm mt-2" onClick={() => setPasteText(DEMO_CSV_TEXT)} data-testid="import-fill-demo">
                Fill demo rows
              </button>
            </div>
          )}
          <div>
            <label htmlFor="import-seller" className="eyebrow mb-1.5 block">
              Seller scope <span className="normal-case tracking-normal text-[var(--ink-muted)]">(optional)</span>
            </label>
            <select id="import-seller" data-testid="import-seller" value={sellerId} onChange={(e) => setSellerId(e.target.value)} className="w-full">
              <option value="">All sellers</option>
              {(meta?.sellers || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-primary" onClick={() => void runDryRun()} disabled={running || hardLocked} data-testid="import-dry-run-button">
                {running ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Upload size={13} strokeWidth={1.5} />}
                {running ? "Inspecting…" : "Run dry-run"}
              </button>
            </div>
          </div>
        </div>
        <p className="mt-3 text-xs text-[var(--ink-muted)]">
          Required header: <span className="font-mono text-[var(--ink-secondary)]">order_id</span>. Optional:{" "}
          <span className="font-mono text-[var(--ink-secondary)]">paid_date</span> (ISO or DD/MM/YYYY, required for PAID, no future dates),{" "}
          <span className="font-mono text-[var(--ink-secondary)]">amount</span> (INR) or <span className="font-mono text-[var(--ink-secondary)]">amount_paise</span>, and{" "}
          <span className="font-mono text-[var(--ink-secondary)]">upi_ref</span>. Rows are matched on (mediator, normalized order ID) and compared against the expected refund amount.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded border border-[var(--hairline)] bg-[var(--canvas)] px-3 py-2 text-xs" data-testid="import-demo-files">
          <span className="font-semibold text-[var(--ink-secondary)]">Try a demo sheet:</span>
          <a href="/demo-payout-sheet.csv" download className="btn btn-sm" data-testid="import-demo-csv">
            Demo CSV
          </a>
          <a href="/demo-payout-sheet.xlsx" download className="btn btn-sm" data-testid="import-demo-xlsx">
            Demo XLSX
          </a>
          <span className="text-[var(--ink-muted)]">
            Demo file has 2 matched rows and 6 conflicts (already paid, amount mismatch, unknown order, duplicate, future date, formula injection). Uses demo order IDs; dates are 2026-12-20.
          </span>
        </div>
        {runError ? (
          <div className="error-banner mt-3" role="alert">
            <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <span>{runError}</span>
          </div>
        ) : null}
      </section>

      {diff ? (
        <section className="mt-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="section-heading">Step 2 · Diff preview</h2>
              <span className="font-mono text-xs tabular-nums text-[var(--ink-muted)]">{diff.filename}</span>
              <StatusPill status={diff.status} />
            </div>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDiff(null)}>
              Clear preview
            </button>
          </div>

          <MetricStrip
            dense
            items={[
              { label: "Total rows", value: diff.total_rows },
              { label: "Matched", value: diff.matched_rows, tone: "paid" },
              { label: "Conflicts", value: diff.conflict_rows, tone: diff.conflict_rows > 0 ? "danger" : "default" },
              { label: "Force-selected", value: selectedForceCount, tone: selectedForceCount > 0 ? "pending" : "default" },
              { label: "Applied", value: diff.applied_rows, tone: diff.applied_rows > 0 ? "paid" : "default" },
            ]}
          />

          <div className="mt-3">
            <DiffTable rows={diff.rows || []} selectedForceIds={forceIds} onToggleForce={toggleForce} applied={applied} error={applyError} />
          </div>

          {applyResult ? (
            <div className="success-banner mt-3" role="status" data-testid="import-apply-success">
              <CheckCircle2 size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold">
                  Applied {applyResult.applied_rows} row{applyResult.applied_rows === 1 ? "" : "s"} · skipped {applyResult.skipped_rows}.
                </div>
                <div className="mt-1 space-y-0.5 text-xs">
                  {applyResult.results
                    .filter((r) => r.outcome === "applied")
                    .map((r) => (
                      <div key={r.row_id} className="font-mono tabular-nums">
                        {r.normalized_order_id} → PAID on {r.paid_at} · ref {r.payout_ref}
                        {r.force_override ? " (force override)" : ""}
                      </div>
                    ))}
                </div>
              </div>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--hairline)] bg-[var(--surface)] px-4 py-3">
            <div className="text-xs text-[var(--ink-secondary)]">
              {applied ? (
                <span className="text-[var(--status-paid)]">This import has been applied. Paid dates, payout refs, audit logs, and billing ledger entries are committed.</span>
              ) : (
                <span className="text-[var(--ink-secondary)]">
                  Step 3 · Explicit apply will mark <span className="font-mono tabular-nums text-[var(--ink)]">{applyableCount}</span> order(s) PAID, write immutable audit logs, and insert unit-billing ledger entries in one transaction.
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void apply()}
              disabled={applying || applied || hardLocked || applyableCount === 0}
              data-testid="import-apply-button"
            >
              {applying ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <CheckCircle2 size={13} strokeWidth={1.5} />}
              {applying ? "Applying…" : applied ? "Applied" : `Apply ${applyableCount} row${applyableCount === 1 ? "" : "s"}`}
            </button>
          </div>
        </section>
      ) : null}

      <section className="mt-6">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="section-heading">Import history</h2>
          <span className="text-xs text-[var(--ink-muted)]">Dry-runs are stored for audit and can be inspected before or after apply.</span>
        </div>
        <LedgerTable
          columns={historyColumns}
          rows={meta?.imports || []}
          rowKey={(i) => i.import_id}
          loading={metaLoading}
          error={null}
          searchable
          searchPlaceholder="Search file name or status…"
          searchText={(i) => [i.filename, i.status].join(" ")}
          emptyTitle="No imports yet"
          emptyHint="Run a dry-run above to inspect a payout sheet diff."
          skeletonRows={3}
          ariaLabel="Import history"
        />
      </section>
    </div>
  );
}
