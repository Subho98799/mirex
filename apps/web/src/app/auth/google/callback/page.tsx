"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2 } from "lucide-react";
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
        <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 rotate-[-3deg] items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--ink)] shadow-[2px_2px_0_var(--blue)]">
              <img src="/mirex-mark-yellow.png" alt="" width={128} height={139} className="h-[24px] w-auto" aria-hidden="true" />
            </span>
            <div>
              <img src="/mirex-wordmark-ink.png" alt="MIREX" width={480} height={111} className="block h-[16px] w-auto" />
              <div className="mt-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--ink-muted)]">Google sign-in</div>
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
