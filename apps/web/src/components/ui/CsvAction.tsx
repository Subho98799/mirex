"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { downloadCsv } from "@/lib/csvDownload";
import { errorMessage } from "@/lib/api";

export default function CsvAction({
  path,
  label = "Export CSV",
  filename,
  disabled = false,
  className = "btn btn-sm",
  testId,
}: {
  path: string;
  label?: string;
  filename?: string;
  disabled?: boolean;
  className?: string;
  testId?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await downloadCsv(path, filename);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" className={className} onClick={run} disabled={disabled || busy} data-testid={testId}>
        {busy ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Download size={13} strokeWidth={1.5} />}
        {busy ? "Preparing…" : label}
      </button>
      {error ? (
        <span className="text-xs text-[var(--status-danger)]" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
