import type { CSSProperties } from "react";
import { STATUS_LABELS, statusTone } from "@/lib/format";

const TONES: Record<string, CSSProperties> = {
  paid: { color: "var(--status-paid)", borderColor: "var(--status-paid-border)", background: "var(--status-paid-bg)" },
  pending: { color: "var(--status-pending)", borderColor: "var(--status-pending-border)", background: "var(--status-pending-bg)" },
  danger: { color: "var(--status-danger)", borderColor: "var(--status-danger-border)", background: "var(--status-danger-bg)" },
  neutral: { color: "var(--status-neutral)", borderColor: "var(--status-neutral-border)", background: "var(--status-neutral-bg)" },
  accent: { color: "var(--accent)", borderColor: "rgba(34, 211, 238, 0.35)", background: "rgba(34, 211, 238, 0.08)" },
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
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-2xs font-medium uppercase tracking-wide"
      style={style}
    >
      {dot ? <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: style.color as string }} aria-hidden="true" /> : null}
      {label || STATUS_LABELS[status] || status.replaceAll("_", " ")}
    </span>
  );
}
