"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ArrowDown, ArrowUp, Inbox, Search } from "lucide-react";

export interface LedgerColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  align?: "left" | "right";
  className?: string;
  sortValue?: (row: T) => string | number;
  headerClassName?: string;
}

export interface LedgerTableProps<T> {
  columns: LedgerColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  emptyTitle?: string;
  emptyHint?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  searchText?: (row: T) => string;
  onRowClick?: (row: T) => void;
  selectedKey?: string | null;
  rowHeight?: number;
  toolbar?: ReactNode;
  skeletonRows?: number;
  initialSort?: { key: string; dir: "asc" | "desc" };
  ariaLabel?: string;
}

export default function LedgerTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  error = null,
  emptyTitle = "No records",
  emptyHint,
  searchable = true,
  searchPlaceholder = "Filter…",
  searchText,
  onRowClick,
  selectedKey = null,
  rowHeight = 48,
  toolbar,
  skeletonRows = 6,
  initialSort,
  ariaLabel = "Ledger table",
}: LedgerTableProps<T>) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<string | null>(initialSort?.key ?? null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(initialSort?.dir ?? "asc");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      if (!searchable) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [searchable]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = rows;
    if (q) {
      out = out.filter((row) => {
        const haystack = searchText ? searchText(row) : JSON.stringify(row);
        return haystack.toLowerCase().includes(q);
      });
    }
    if (sortKey) {
      const col = columns.find((c) => c.key === sortKey);
      if (col?.sortValue) {
        const sv = col.sortValue;
        out = [...out].sort((a, b) => {
          const av = sv(a);
          const bv = sv(b);
          if (typeof av === "number" && typeof bv === "number") return sortDir === "asc" ? av - bv : bv - av;
          return sortDir === "asc" ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
        });
      }
    }
    return out;
  }, [rows, query, searchText, sortKey, sortDir, columns]);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const colCount = columns.length;

  return (
    <div className="hairline-card overflow-hidden">
      {(searchable || toolbar) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-4 py-3">
          {searchable ? (
            <label className="relative flex min-w-[180px] flex-1 items-center sm:max-w-xs">
              <Search size={14} strokeWidth={2} className="pointer-events-none absolute left-3 text-[var(--ink-muted)]" />
              <span className="sr-only">{searchPlaceholder}</span>
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="h-9 min-h-0 w-full rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] py-1.5 pl-8 pr-3 text-[13px] shadow-[2px_2px_0_var(--ink)]"
              />
            </label>
          ) : (
            <span />
          )}
          {toolbar ? <div className="flex flex-wrap items-center gap-2">{toolbar}</div> : null}
        </div>
      )}

      {error ? (
        <div className="p-3">
          <div className="error-banner" role="alert">
            <AlertCircle size={15} strokeWidth={2} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table aria-label={ariaLabel} className="tabular-nums">
          <thead>
            <tr className="border-b-[1.5px] border-[var(--ink)] bg-[var(--surface)]">
              {columns.map((col) => {
                const sortable = Boolean(col.sortValue);
                const active = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    className={`whitespace-nowrap px-4 py-3 text-2xs font-extrabold uppercase tracking-[0.09em] text-[var(--ink-secondary)] ${col.align === "right" ? "text-right" : "text-left"} ${col.headerClassName || ""}`}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-1 uppercase tracking-[0.09em] text-[var(--ink-secondary)] hover:text-[var(--blue-deep)]"
                        aria-label={`Sort by ${col.header}`}
                      >
                        {col.header}
                        {active ? (
                          sortDir === "asc" ? (
                            <ArrowUp size={12} strokeWidth={2.2} />
                          ) : (
                            <ArrowDown size={12} strokeWidth={2.2} />
                          )
                        ) : null}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: skeletonRows }).map((_, i) => (
                <tr key={`sk-${i}`} className="border-b border-[var(--ink)]/10 last:border-b-0" style={{ height: rowHeight }}>
                  {columns.map((col, ci) => (
                    <td key={col.key} className="px-4 py-2.5">
                      <div className="skeleton" style={{ width: `${55 + ((i * 17 + ci * 23) % 35)}%` }} />
                    </td>
                  ))}
                </tr>
              ))
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="px-4 py-14 text-center">
                  <div className="mx-auto flex max-w-sm flex-col items-center gap-2.5">
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl border-[1.5px] border-[var(--ink)] bg-[var(--yellow)] text-[var(--ink)] shadow-[2px_2px_0_var(--ink)]">
                      <Inbox size={20} strokeWidth={2} />
                    </span>
                    <div className="text-[15px] font-extrabold text-[var(--ink)]">{query ? "No rows match this filter" : emptyTitle}</div>
                    {emptyHint ? <div className="text-xs font-medium leading-5 text-[var(--ink-muted)]">{query ? "Clear the filter to see all rows." : emptyHint}</div> : null}
                  </div>
                </td>
              </tr>
            ) : (
              filtered.map((row) => {
                const key = rowKey(row);
                const selected = selectedKey === key;
                return (
                  <tr
                    key={key}
                    className={`border-b border-[var(--ink)]/10 transition-colors last:border-b-0 ${onRowClick ? "cursor-pointer hover:bg-[#fff8e6] focus-visible:bg-[#fff8e6]" : "hover:bg-[#fffdf5]"}`}
                    style={{ height: rowHeight, background: selected ? "#e8f1fe" : undefined }}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onRowClick(row);
                            }
                          }
                        : undefined
                    }
                    tabIndex={onRowClick ? 0 : undefined}
                    aria-selected={onRowClick ? selected : undefined}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`whitespace-nowrap px-4 py-3 align-middle text-[13px] text-[var(--ink)] ${col.align === "right" ? "text-right" : "text-left"} ${col.className || ""}`}
                      >
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {!loading && filtered.length > 0 ? (
        <div className="border-t-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-4 py-2 text-2xs font-semibold text-[var(--ink-muted)]">
          <span className="font-mono tabular-nums text-[var(--ink-secondary)]">{filtered.length}</span> {filtered.length === 1 ? "row" : "rows"}
          {query ? ` of ${rows.length}` : ""}
        </div>
      ) : null}
    </div>
  );
}
