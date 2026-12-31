import type { CSSProperties } from "react";
import { STATUS_LABELS, statusTone } from "@/lib/format";

const TONES: Record<string, CSSProperties> = {
  paid: { color: "#147a43", borderColor: "var(--ink)", background: "var(--status-paid-bg)" },
  pending: { color: "#8a5a00", borderColor: "var(--ink)", background: "var(--status-pending-bg)" },
  danger: { color: "#b8231e", borderColor: "var(--ink)", background: "var(--status-danger-bg)" },
  neutral: { color: "#4b4a45", borderColor: "var(--ink)", background: "var(--status-neutral-bg)" },
  accent: { color: "#1557bf", borderColor: "var(--ink)", background: "#e8f1fe" },
};

export default function StatusPill({
  status,
  label,
  tone,
  dot = true,
}: {
  status: string;
  label?: string;
  tone?: keyof typeof TONES;
  dot?: boolean;
}) {
  const resolvedTone = tone || statusTone(status);
  const style = TONES[resolvedTone] || TONES.neutral;
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border-[1.5px] px-2.5 py-0.5 text-2xs font-extrabold uppercase tracking-[0.04em]"
      style={{ ...style, boxShadow: "1.5px 1.5px 0 var(--ink)" }}
    >
      {dot ? <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: style.color as string }} aria-hidden="true" /> : null}
      {label || STATUS_LABELS[status] || status.replaceAll("_", " ")}
    </span>
  );
}
