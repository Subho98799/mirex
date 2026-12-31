"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export default function SlideDrawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = 480,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Focus once on open: first input/textarea/select inside the drawer, else the panel.
    // This effect must not depend on `onClose` because inline callbacks change every
    // render and would steal focus back to the panel on each keystroke.
    const timer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const active = document.activeElement;
      if (active && active !== panel && panel.contains(active)) return;
      const firstField = panel.querySelector<HTMLElement>(
        "input:not([type='hidden']):not([disabled]), textarea:not([disabled]), select:not([disabled])",
      );
      (firstField ?? panel).focus();
    }, 0);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
      window.clearTimeout(timer);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="presentation">
      <button
        type="button"
        aria-label="Close drawer"
        className="absolute inset-0 cursor-default bg-[rgba(17,17,17,0.55)]"
        onClick={onClose}
        tabIndex={-1}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="relative flex h-full max-w-full flex-col border-l-[2px] border-[var(--ink)] bg-[var(--canvas)] shadow-[-8px_0_0_rgba(17,17,17,0.25)] outline-none"
        style={{ width }}
      >
        <div className="flex items-start justify-between gap-4 border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-[22px] font-extrabold leading-tight tracking-[-0.03em] text-[var(--ink)]">{title}</h2>
            {subtitle ? <p className="mt-1 text-xs font-medium text-[var(--ink-secondary)]">{subtitle}</p> : null}
          </div>
          <button type="button" className="btn btn-icon btn-ghost shrink-0" onClick={onClose} aria-label="Close">
            <X size={17} strokeWidth={2.2} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer ? <div className="border-t-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] px-5 py-4">{footer}</div> : null}
      </div>
    </div>
  );
}
