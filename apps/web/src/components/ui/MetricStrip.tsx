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
  accent: "var(--accent)",
  paid: "var(--status-paid)",
  pending: "var(--status-pending)",
  danger: "var(--status-danger)",
};

export default function MetricStrip({ items, dense = false }: { items: MetricItem[]; dense?: boolean }) {
  const cols = Math.min(Math.max(items.length, 1), 4);
  return (
    <div
      className="hairline-card grid overflow-hidden"
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${dense ? 140 : 170}px, 1fr))` }}
    >
      {items.map((item, idx) => (
        <div
          key={item.label + idx}
          className={`min-w-0 px-4 ${dense ? "py-3" : "py-4"}`}
          style={{ borderLeft: idx === 0 ? "none" : "1px solid var(--hairline)" }}
          data-testid={item.testId}
        >
          <div className="eyebrow truncate">{item.label}</div>
          <div
            className="mt-1.5 truncate font-mono text-[20px] font-medium leading-7 tracking-tight tabular-nums"
            style={{ color: TONE_COLORS[item.tone || "default"] }}
          >
            {item.value}
          </div>
          {item.sub ? <div className="mt-0.5 truncate text-xs text-[var(--ink-muted)]">{item.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}
