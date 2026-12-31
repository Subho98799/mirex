import type { ReactNode } from "react";

export interface MetricItem {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "default" | "accent" | "paid" | "pending" | "danger";
  testId?: string;
}

const TONE_COLORS: Record<string, string> = {
  default: "var(--ink)",
  accent: "var(--blue-deep)",
  paid: "var(--status-paid)",
  pending: "#a36b00",
  danger: "var(--status-danger)",
};

const TONE_BG: Record<string, string> = {
  default: "var(--surface)",
  accent: "#e8f1fe",
  paid: "var(--status-paid-bg)",
  pending: "var(--status-pending-bg)",
  danger: "var(--status-danger-bg)",
};

export default function MetricStrip({ items, dense = false }: { items: MetricItem[]; dense?: boolean }) {
  const minCol = dense ? 140 : items.length >= 7 ? 132 : 165;
  return (
    <div
      className="hairline-card grid overflow-hidden"
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${minCol}px, 1fr))` }}
    >
      {items.map((item, idx) => (
        <div
          key={item.label + idx}
          className={`group min-w-0 transition-colors ${dense ? "px-4 py-3" : "px-5 py-4"}`}
          style={{
            borderLeft: idx === 0 ? "none" : "1.5px solid var(--ink)",
            background: (item.tone && item.tone !== "default" ? TONE_BG[item.tone] : undefined) || undefined,
          }}
          data-testid={item.testId}
        >
          <div className="eyebrow truncate !text-[10px]">{item.label}</div>
          <div
            className="mt-1.5 truncate font-mono text-[24px] font-semibold leading-8 tracking-[-0.03em] tabular-nums"
            style={{ color: TONE_COLORS[item.tone || "default"] }}
          >
            {item.value}
          </div>
          {item.sub ? <div className="mt-0.5 truncate text-xs font-semibold text-[var(--ink-muted)]">{item.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}
