"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, ShieldCheck } from "lucide-react";
import { authApi, errorMessage } from "@/lib/api";

export default function GoogleCallbackPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthError = params.get("error");
    const code = params.get("code");
    const state = params.get("state");
    if (oauthError) {
      setError(oauthError === "access_denied" ? "Google sign-in was cancelled." : "Google sign-in failed. Please try again.");
      return;
    }
    if (!code) {
      setError("Google did not return an authorization code.");
      return;
    }
    let cancelled = false;
    authApi
      .googleLogin({ code, state: state || undefined })
      .then((res) => {
        if (cancelled) return;
        const target = res.redirect_to && res.redirect_to.startsWith("/") && !res.redirect_to.startsWith("//") ? res.redirect_to : "/deals";
        router.replace(target);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="hairline-card w-full max-w-[420px] p-6">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded border border-[var(--accent)] bg-[rgba(34,211,238,0.08)] text-[var(--accent)]">
            <ShieldCheck size={17} strokeWidth={1.5} />
          </span>
          <div>
            <div className="text-base font-semibold leading-5 tracking-tight">MIREX</div>
            <div className="eyebrow">Google sign-in</div>
          </div>
        </div>
        <div className="mt-5" data-testid="google-callback-status">
          {error ? (
            <div className="space-y-4">
              <div className="error-banner" role="alert">
                <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
              <Link href="/login" className="btn w-full">
                Back to sign in
              </Link>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[13px] text-[var(--ink-secondary)]">
              <Loader2 size={15} strokeWidth={1.5} className="animate-spin text-[var(--accent)]" />
              Verifying your Google account…
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
