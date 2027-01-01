import { API_BASE, ApiError, apiAuthHeaders } from "./api";

function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = /filename="?([^";]+)"?/i.exec(header);
  return match?.[1]?.replace(/[^A-Za-z0-9._-]/g, "_") || fallback;
}

export async function downloadCsv(path: string, fallbackFilename = "mirex-export.csv"): Promise<void> {
  const res = await fetch(`${API_BASE}${path}`, { credentials: "include", cache: "no-store", headers: apiAuthHeaders() });
  if (!res.ok) {
    let code = "DOWNLOAD_FAILED";
    let message = `Export failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail && typeof data.detail === "object") {
        code = data.detail.code || code;
        message = data.detail.message || message;
      }
    } catch {
      // ignore
    }
    throw new ApiError(res.status, code, message);
  }
  const blob = await res.blob();
  const filename = filenameFromDisposition(res.headers.get("content-disposition"), fallbackFilename);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
