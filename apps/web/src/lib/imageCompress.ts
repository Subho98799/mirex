// Client-side proof compression: WebP (fallback JPEG), max dimension 1280px, strict byte cap.
// Raw screenshots never leave the browser uncompressed.

export const PROOF_MAX_BYTES = 3_145_728; // 3 MiB
export const PROOF_MAX_DIMENSION = 1280;
export const ALLOWED_INPUT_MIME = ["image/jpeg", "image/png", "image/webp"] as const;

export interface CompressedImage {
  blob: Blob;
  mimeType: "image/webp" | "image/jpeg";
  width: number;
  height: number;
  originalBytes: number;
  compressedBytes: number;
}

async function decode(file: File): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      close: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image"));
      el.src = url;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      close: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

export async function compressImage(file: File): Promise<CompressedImage> {
  if (!ALLOWED_INPUT_MIME.includes(file.type as (typeof ALLOWED_INPUT_MIME)[number])) {
    throw new Error("Only JPEG, PNG, or WebP images are allowed");
  }
  if (file.size === 0) throw new Error("Image file is empty");
  const decoded = await decode(file);
  try {
    const scale = Math.min(1, PROOF_MAX_DIMENSION / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable in this browser");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#ffffff";
    // WebP supports alpha; fill white only for JPEG fallback below.
    decoded.draw(ctx, width, height);

    const attempts: Array<{ type: "image/webp" | "image/jpeg"; quality: number }> = [
      { type: "image/webp", quality: 0.82 },
      { type: "image/webp", quality: 0.68 },
      { type: "image/webp", quality: 0.55 },
      { type: "image/jpeg", quality: 0.78 },
      { type: "image/jpeg", quality: 0.6 },
    ];
    for (const attempt of attempts) {
      if (attempt.type === "image/jpeg") {
        // Flatten transparency for JPEG.
        const flat = document.createElement("canvas");
        flat.width = width;
        flat.height = height;
        const fctx = flat.getContext("2d");
        if (fctx) {
          fctx.fillStyle = "#ffffff";
          fctx.fillRect(0, 0, width, height);
          fctx.drawImage(canvas, 0, 0);
          const blob = await toBlob(flat, attempt.type, attempt.quality);
          if (blob && blob.size > 0 && blob.size <= PROOF_MAX_BYTES) {
            return { blob, mimeType: "image/jpeg", width, height, originalBytes: file.size, compressedBytes: blob.size };
          }
        }
        continue;
      }
      const blob = await toBlob(canvas, attempt.type, attempt.quality);
      if (blob && blob.type === attempt.type && blob.size > 0 && blob.size <= PROOF_MAX_BYTES) {
        return { blob, mimeType: attempt.type, width, height, originalBytes: file.size, compressedBytes: blob.size };
      }
    }
    throw new Error("Image could not be compressed under 3 MB. Try a smaller screenshot.");
  } finally {
    decoded.close();
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
