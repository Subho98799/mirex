"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, KeyRound, Loader2, Lock, Mail } from "lucide-react";
import type { AuthConfig } from "@contracts/types";
import { API_BASE, ApiError, authApi, errorMessage } from "@/lib/api";

type Tab = "buyer" | "mediator" | "admin";
type OtpMethod = "email" | "sms";

const FALLBACK_CONFIG: AuthConfig = {
  google_oauth_enabled: true,
  google_oauth_configured: false,
  google_client_id: "",
  google_redirect_uri: "",
  google_dev_mode: false,
  google_dev_email: null,
  email_otp_enabled: true,
  sms_otp_enabled: false,
  otp_dev_mode: false,
};

const OAUTH_ERRORS: Record<string, string> = {
  google_failed: "Google sign-in could not be verified. Please try again.",
  google_denied: "Google sign-in was cancelled.",
  google_state: "Google sign-in session expired. Please try again.",
  google_disabled: "Google sign-in is disabled on this server.",
  google_conflict: "This Google account conflicts with an existing buyer email. Contact support.",
};

const RESEND_SECONDS = 60;

function retryAfterSeconds(err: unknown): number | null {
  if (!(err instanceof ApiError)) return null;
  const detail = err.detail as { retry_after_seconds?: unknown } | undefined;
  const value = detail && typeof detail === "object" ? detail.retry_after_seconds : null;
  return typeof value === "number" && value > 0 ? Math.ceil(value) : null;
}

function GoogleGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none">
      <path
        d="M21.6 12.23c0-.68-.06-1.33-.18-1.95H12v3.69h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.33 2.98-7.27Z"
        fill="#4285F4"
      />
      <path
        d="M12 22c2.7 0 4.96-.9 6.62-2.5l-3.24-2.51c-.9.6-2.05.96-3.38.96-2.6 0-4.8-1.76-5.59-4.12H3.06v2.59A10 10 0 0 0 12 22Z"
        fill="#34A853"
      />
      <path
        d="M6.41 13.83A6 6 0 0 1 6.1 12c0-.64.11-1.25.31-1.83V7.58H3.06A10 10 0 0 0 2 12c0 1.61.39 3.14 1.06 4.42l3.35-2.59Z"
        fill="#FBBC05"
      />
      <path
        d="M12 6.05c1.47 0 2.79.5 3.83 1.5l2.87-2.87C16.95 3.05 14.7 2 12 2a10 10 0 0 0-8.94 5.58l3.35 2.59C7.2 7.81 9.4 6.05 12 6.05Z"
        fill="#EA4335"
      />
    </svg>
  );
}

function OtpSlots({
  value,
  onChange,
  id,
  testId,
  focused,
  onFocus,
  onBlur,
}: {
  value: string;
  onChange: (next: string) => void;
  id: string;
  testId: string;
  focused: boolean;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const digits = value.replace(/[^0-9]/g, "").slice(0, 6).split("");
  const activeIndex = focused ? Math.min(digits.length, 5) : -1;
  return (
    <div className="relative">
      <div className="grid grid-cols-6 gap-2" aria-hidden="true">
        {Array.from({ length: 6 }).map((_, i) => {
          const active = i === activeIndex;
          return (
            <div
              key={i}
              className="flex h-12 items-center justify-center rounded-xl border-[1.5px] font-mono text-xl font-semibold tabular-nums"
              style={{
                borderColor: "var(--ink)",
                background: active ? "#fff7e6" : "var(--surface)",
                boxShadow: active ? "0 0 0 3px rgba(26,115,232,0.25), 2px 2px 0 var(--ink)" : "2px 2px 0 rgba(17,17,17,0.85)",
                color: digits[i] ? "var(--ink)" : "var(--ink-muted)",
              }}
            >
              {digits[i] ?? <span className="h-4 w-0.5 bg-[var(--hairline-strong)]" />}
            </div>
          );
        })}
      </div>
      <input
        id={id}
        data-testid={testId}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{4,10}"
        required
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, "").slice(0, 10))}
        onFocus={onFocus}
        onBlur={onBlur}
        aria-label="6-digit code"
        placeholder="••••••"
        className="absolute inset-0 h-full w-full cursor-text opacity-0"
      />
    </div>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("buyer");
  const [next, setNext] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const googleRedirectRef = useRef(false);

  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configTick, setConfigTick] = useState(0);
  const [otpMethod, setOtpMethod] = useState<OtpMethod>("email");

  // Email OTP state
  const [email, setEmail] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [emailCode, setEmailCode] = useState("");
  const [emailName, setEmailName] = useState("");
  const [emailDevOtp, setEmailDevOtp] = useState<string | null>(null);
  const [emailFocused, setEmailFocused] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  // Phone/SMS OTP state (dormant unless AUTH_ENABLE_SMS_OTP=true)
  const [phone, setPhone] = useState("");
  const [smsSent, setSmsSent] = useState(false);
  const [smsCode, setSmsCode] = useState("");
  const [smsName, setSmsName] = useState("");
  const [smsDevOtp, setSmsDevOtp] = useState<string | null>(null);
  const [smsFocused, setSmsFocused] = useState(false);

  // Staff state
  const [staffEmail, setStaffEmail] = useState("");
  const [staffPassword, setStaffPassword] = useState("");

  // If the browser restores this page from back/forward cache after the user backs out
  // of Google sign-in, clear the "Connecting to Google…" state and ask them to try again.
  useEffect(() => {
    const onPageShow = () => {
      if (!googleRedirectRef.current) return;
      googleRedirectRef.current = false;
      setBusy((b) => (b === "google" ? null : b));
      setError("Google sign-in was cancelled. Please try again.");
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const n = params.get("next");
    if (n && n.startsWith("/") && !n.startsWith("//")) setNext(n);
    const oauthErr = params.get("error");
    if (oauthErr) setError(OAUTH_ERRORS[oauthErr] || "Sign-in failed. Please try again.");
  }, []);

  useEffect(() => {
    let cancelled = false;
    setConfigError(null);
    authApi
      .config()
      .then((cfg) => {
        if (cancelled) return;
        setConfig(cfg);
        if (!cfg.email_otp_enabled && cfg.sms_otp_enabled) setOtpMethod("sms");
      })
      .catch((err) => {
        if (cancelled) return;
        setConfig(FALLBACK_CONFIG);
        setConfigError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [configTick]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = window.setTimeout(() => setResendIn((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [resendIn]);

  const redirectAfter = (role: string, redirectTo?: string) => {
    if (role === "buyer") {
      const target = redirectTo && redirectTo.startsWith("/") && !redirectTo.startsWith("//") ? redirectTo : next || "/deals";
      router.replace(target);
    } else if (role === "mediator_user") {
      router.replace(next && next.startsWith("/mediator") ? next : "/mediator");
    } else {
      router.replace(next && next.startsWith("/admin") ? next : "/admin");
    }
  };

  const googleLogin = async () => {
    if (!config) return;
    setError(null);
    if (config.google_dev_mode) {
      setBusy("google");
      try {
        const res = await authApi.googleLogin({ credential: "dev-mode-google" });
        redirectAfter(res.principal.role);
      } catch (err) {
        setError(errorMessage(err));
        setBusy(null);
      }
      return;
    }
    if (!config.google_oauth_configured) {
      setError("Google sign-in is not configured on this server yet.");
      return;
    }
    setBusy("google");
    googleRedirectRef.current = true;
    window.location.href = `${API_BASE}/api/auth/google/start?next=${encodeURIComponent(next || "/deals")}`;
  };

  const sendEmailOtp = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    setBusy("email-send");
    try {
      const res = await authApi.requestEmailOtp(email.trim());
      setEmail(res.email || email.trim());
      setEmailSent(true);
      setEmailDevOtp(res.dev_otp || null);
      setEmailCode("");
      setResendIn(res.resend_cooldown_seconds ?? RESEND_SECONDS);
    } catch (err) {
      const wait = retryAfterSeconds(err);
      if (wait) {
        setResendIn((current) => Math.max(current, wait));
        setError(`${errorMessage(err)} You can request a new code in ${wait} seconds.`);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(null);
    }
  };

  const verifyEmailOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!emailName.trim()) {
      setError("Enter your display name to continue.");
      return;
    }
    setBusy("email-verify");
    try {
      const res = await authApi.verifyEmailOtp(email.trim(), emailCode.trim(), emailName.trim());
      redirectAfter(res.principal.role);
    } catch (err) {
      if (err instanceof ApiError && err.code === "INVALID_OTP") {
        setError("Incorrect code. Check the 6-digit code from your email and try again.");
      } else {
        setError(errorMessage(err));
      }
      setBusy(null);
    }
  };

  const sendSmsOtp = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    setBusy("sms-send");
    try {
      const res = await authApi.requestOtp(phone.trim());
      setPhone(res.phone_e164 || phone.trim());
      setSmsSent(true);
      setSmsDevOtp(res.dev_otp || null);
      setSmsCode("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const verifySmsOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!smsName.trim()) {
      setError("Enter your display name to continue.");
      return;
    }
    setBusy("sms-verify");
    try {
      const res = await authApi.verifyOtp(phone.trim(), smsCode.trim(), smsName.trim());
      redirectAfter(res.principal.role);
    } catch (err) {
      if (err instanceof ApiError && err.code === "INVALID_OTP") {
        setError("Incorrect OTP. Check the 6-digit code and try again.");
      } else {
        setError(errorMessage(err));
      }
      setBusy(null);
    }
  };

  const staffLogin = async (e: FormEvent, kind: "mediator" | "admin") => {
    e.preventDefault();
    setError(null);
    setBusy("staff");
    try {
      const res = kind === "mediator" ? await authApi.mediatorLogin(staffEmail.trim(), staffPassword) : await authApi.adminLogin(staffEmail.trim(), staffPassword);
      redirectAfter(res.principal.role);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  const switchTab = (t: Tab) => {
    setTab(t);
    setError(null);
  };

  const switchOtpMethod = (m: OtpMethod) => {
    setOtpMethod(m);
    setError(null);
  };

  const googleEnabled = Boolean(config?.google_oauth_enabled);
  const emailEnabled = Boolean(config?.email_otp_enabled);
  const smsEnabled = Boolean(config?.sms_otp_enabled);
  const anyBuyerMethod = googleEnabled || emailEnabled || smsEnabled;
  const showEmail = emailEnabled && (otpMethod === "email" || !smsEnabled);
  const showSms = smsEnabled && (otpMethod === "sms" || !emailEnabled);

  return (
    <main className="flex min-h-screen flex-col lg:flex-row">
      {/* Left festival brand panel (desktop) */}
      <aside className="relative hidden flex-1 flex-col justify-between overflow-hidden border-r-[2px] border-[var(--ink)] bg-[var(--blue-deep)] p-10 text-white lg:flex xl:p-14">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.18]"
          aria-hidden="true"
          style={{
            backgroundImage: "radial-gradient(#ffffff 1.2px, transparent 1.2px)",
            backgroundSize: "24px 24px",
          }}
        />
        <div className="pointer-events-none absolute -right-20 top-24 h-64 w-64 rotate-12 rounded-[40px] border-[2px] border-[var(--ink)] !bg-[var(--yellow)]" aria-hidden="true" />
        <div className="pointer-events-none absolute -left-16 bottom-32 h-40 w-40 rounded-full border-[2px] border-[var(--ink)] !bg-[var(--red)]" aria-hidden="true" />
        <div className="pointer-events-none absolute right-24 bottom-16 h-20 w-20 -rotate-12 rounded-2xl border-[2px] border-[var(--ink)] !bg-[var(--green)]" aria-hidden="true" />

        <div className="relative flex items-center justify-between gap-3">
          <Link href="/" className="flex items-center gap-2.5 text-white no-underline hover:no-underline">
            <span className="flex h-9 w-9 rotate-[-3deg] items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] !bg-[var(--yellow)] shadow-[2px_2px_0_var(--ink)]">
              <img src="/mirex-mark-ink.png" alt="" width={128} height={139} className="h-[22px] w-auto" aria-hidden="true" />
            </span>
            <span className="flex items-center gap-2">
              <img src="/mirex-wordmark-cream.png" alt="MIREX" width={480} height={111} className="h-[15px] w-auto" />
              <span className="rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--ink)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--yellow)]">
                by VFinite
              </span>
            </span>
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--ink)] no-underline shadow-[2px_2px_0_var(--ink)] hover:no-underline"
          >
            <ArrowLeft size={13} strokeWidth={2} />
            Back to home
          </Link>
        </div>

        <div className="relative max-w-xl">
          <span className="sticker -rotate-2 !bg-[var(--yellow)] !text-[var(--ink)]">Deal reconciliation OS</span>
          <h1 className="mt-6 text-[42px] font-extrabold leading-[0.98] tracking-[-0.05em] text-white xl:text-[54px]">
            Proof-verified deals.{" "}
            <span className="relative inline-block">
              <span className="marker-yellow !text-[var(--ink)]">Reconciled.</span>
            </span>
          </h1>
          <p className="hand mt-4 -rotate-1 text-[26px] leading-none text-[var(--yellow)]">
            without the spreadsheet chaos.
          </p>
          <p className="mt-5 max-w-md text-[15px] font-medium leading-7 text-white/85">
            One isolated workspace per mediator. Instant proof verification, sheet-to-portal payout sync, and a
            billing ledger that only charges per verified completed deal.
          </p>

          <ul className="mt-7 space-y-2.5 text-[13.5px] font-semibold text-white">
            {[
              "Strict tenant isolation on every record",
              "Zero escrow custody — refunds settle off-platform",
              "Google OAuth primary, Email OTP fallback",
            ].map((line) => (
              <li key={line} className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)] !bg-[var(--green)] text-white">
                  <CheckCircle2 size={12} strokeWidth={2.6} />
                </span>
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative flex flex-wrap items-center gap-2 font-mono text-2xs font-semibold tabular-nums">
          <span className="rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-3 py-1.5 text-[var(--ink)] shadow-[2px_2px_0_var(--ink)]">₹3–₹5 / verified deal</span>
          <span className="rounded-full border-[1.5px] border-[var(--ink)] !bg-[var(--yellow)] px-3 py-1.5 text-[var(--ink)] shadow-[2px_2px_0_var(--ink)]">₹0 fixed monthly</span>
          <span className="rounded-full border-[1.5px] border-white/40 px-3 py-1.5 text-white/80">mirex.vfinite.com</span>
        </div>
      </aside>

      {/* Right auth panel */}
      <section className="relative flex flex-1 flex-col px-4 py-6 sm:px-6 lg:justify-center lg:py-10">
        <div className="grid-texture grid-fade pointer-events-none absolute inset-0 lg:hidden" aria-hidden="true" />

        {/* Mobile top bar */}
        <div className="relative mb-6 flex items-center justify-between gap-3 lg:hidden">
          <Link href="/" className="flex items-center gap-2 text-[var(--ink)] no-underline hover:no-underline">
            <span className="flex h-9 w-9 rotate-[-3deg] items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--ink)] shadow-[2px_2px_0_var(--blue)]">
              <img src="/mirex-mark-yellow.png" alt="" width={128} height={139} className="h-[22px] w-auto" aria-hidden="true" />
            </span>
            <img src="/mirex-wordmark-ink.png" alt="MIREX" width={480} height={111} className="h-[15px] w-auto" />
            <span className="rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--ink-secondary)]">
              by VFinite
            </span>
          </Link>
          <Link href="/" className="btn btn-sm btn-ghost">
            <ArrowLeft size={13} strokeWidth={2} />
            Home
          </Link>
        </div>

        <div className="relative mx-auto w-full max-w-[460px]">
          <div className="mb-6">
            <span className="sticker rotate-[-2deg] !bg-[var(--yellow)]">Sign in</span>
            <h2 className="mt-4 text-[32px] font-extrabold leading-[1.02] tracking-[-0.045em] text-[var(--ink)]">Sign in to Mirex</h2>
            <p className="mt-2 text-[13.5px] font-medium leading-6 text-[var(--ink-secondary)]">
              Buyers sign in with Google or Email OTP. Mediators and admins use their workspace credentials.
            </p>
          </div>

          <div className="overflow-hidden rounded-[22px] border-[2px] border-[var(--ink)] bg-[var(--surface)] shadow-[6px_6px_0_var(--ink)]">
            <div className="border-b-[1.5px] border-[var(--ink)] bg-[var(--canvas-soft)] p-2" role="tablist" aria-label="Sign in as">
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ["buyer", "Buyer"],
                    ["mediator", "Mediator"],
                    ["admin", "Admin"],
                  ] as Array<[Tab, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    data-testid={`login-tab-${key}`}
                    onClick={() => switchTab(key)}
                    className="relative rounded-full border-[1.5px] px-3 py-2 text-[13px] font-bold transition-all"
                    style={{
                      color: tab === key ? "#ffffff" : "var(--ink-secondary)",
                      background: tab === key ? (key === "buyer" ? "var(--blue-deep)" : key === "mediator" ? "var(--red)" : "var(--green)") : "transparent",
                      borderColor: tab === key ? "var(--ink)" : "transparent",
                      boxShadow: tab === key ? "2px 2px 0 var(--ink)" : undefined,
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-5 sm:p-6">
              {error ? (
                <div className="error-banner mb-4" role="alert">
                  <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}
              {configError ? (
                <div className="error-banner mb-4" role="alert">
                  <AlertCircle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                  <span>{configError}</span>
                  <button type="button" className="link-button ml-auto text-xs" onClick={() => setConfigTick((t) => t + 1)}>
                    Retry
                  </button>
                </div>
              ) : null}

              {tab === "buyer" ? (
                !config ? (
                  <div className="space-y-3" aria-label="Loading sign-in options">
                    <div className="skeleton h-11 w-full" />
                    <div className="skeleton mx-auto h-3 w-10" />
                    <div className="skeleton h-9 w-full" />
                    <div className="skeleton h-9 w-full" />
                  </div>
                ) : !anyBuyerMethod ? (
                  <div className="info-banner" role="status">
                    <span>No buyer sign-in methods are enabled on this server. Contact the platform admin.</span>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {googleEnabled ? (
                      <div>
                        <button
                          type="button"
                          className="btn h-11 w-full !justify-center bg-[var(--surface)] text-[14px]"
                          onClick={() => void googleLogin()}
                          disabled={busy !== null || (!config.google_oauth_configured && !config.google_dev_mode)}
                          data-testid="google-login-button"
                        >
                          {busy === "google" ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <GoogleGlyph />}
                          {busy === "google" ? "Connecting to Google…" : "Continue with Google"}
                        </button>
                        {config.google_dev_mode ? (
                          <p className="mt-2 text-center text-2xs text-[var(--ink-muted)]" data-testid="google-dev-note">
                            Local dev double: server-side Google identity {config.google_dev_email || "google-demo@mirex.test"}
                          </p>
                        ) : !config.google_oauth_configured ? (
                          <p className="mt-2 text-center text-2xs text-[var(--ink-muted)]">
                            Google OAuth is not configured on this server yet.
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    {googleEnabled && (emailEnabled || smsEnabled) ? (
                      <div className="flex items-center gap-3" aria-hidden="true">
                        <span className="h-px flex-1 bg-[var(--hairline)]" />
                        <span className="text-2xs uppercase tracking-[0.14em] text-[var(--ink-muted)]">or</span>
                        <span className="h-px flex-1 bg-[var(--hairline)]" />
                      </div>
                    ) : null}

                    {showEmail ? (
                      !emailSent ? (
                        <form onSubmit={sendEmailOtp} className="space-y-3" data-testid="email-otp-form">
                          <div>
                            <label htmlFor="buyer-email" className="eyebrow mb-1.5 block">
                              Sign in with Email OTP
                            </label>
                            <div className="relative">
                              <Mail
                                size={14}
                                strokeWidth={1.5}
                                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
                                aria-hidden="true"
                              />
                              <input
                                id="buyer-email"
                                data-testid="login-email"
                                type="email"
                                inputMode="email"
                                autoComplete="email"
                                required
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                placeholder="you@example.com"
                                className="w-full pl-9"
                              />
                            </div>
                            <p className="mt-1.5 text-xs leading-5 text-[var(--ink-muted)]">
                              We email a one-time 6-digit code. No phone number or SMS is required.
                            </p>
                          </div>
                          <button type="submit" className="btn btn-primary h-10 w-full" disabled={busy !== null} data-testid="login-send-email-otp">
                            {busy === "email-send" ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Mail size={14} strokeWidth={1.5} />}
                            {busy === "email-send" ? "Sending code…" : "Send email code"}
                          </button>
                        </form>
                      ) : (
                        <form onSubmit={verifyEmailOtp} className="space-y-4" data-testid="email-otp-verify-form">
                          <div className="flex items-center justify-between gap-2 rounded border border-[var(--hairline)] bg-[var(--canvas)] px-3 py-2">
                            <div className="min-w-0">
                              <div className="eyebrow">Code sent to</div>
                              <div className="truncate text-[13px] text-[var(--ink)]">{email}</div>
                            </div>
                            <button
                              type="button"
                              className="link-button text-xs"
                              onClick={() => {
                                setEmailSent(false);
                                setEmailDevOtp(null);
                                setEmailCode("");
                                setError(null);
                                setResendIn(0);
                              }}
                            >
                              Change
                            </button>
                          </div>
                          {emailDevOtp ? (
                            <div className="info-banner" role="status">
                              <span>
                                Local dev mode: no email is sent. Enter this code or click Use code:{" "}
                                <strong className="font-mono tracking-widest tabular-nums" data-testid="dev-otp">
                                  {emailDevOtp}
                                </strong>
                              </span>
                              <button
                                type="button"
                                className="btn btn-sm ml-auto shrink-0"
                                onClick={() => setEmailCode(emailDevOtp)}
                                data-testid="dev-otp-use"
                              >
                                Use code
                              </button>
                            </div>
                          ) : null}
                          <div>
                            <label htmlFor="buyer-email-otp" className="eyebrow mb-1.5 block">
                              6-digit code
                            </label>
                            <OtpSlots
                              id="buyer-email-otp"
                              testId="login-email-otp"
                              value={emailCode}
                              onChange={setEmailCode}
                              focused={emailFocused}
                              onFocus={() => setEmailFocused(true)}
                              onBlur={() => setEmailFocused(false)}
                            />
                            <div className="mt-1.5 flex items-center justify-between gap-2 text-2xs text-[var(--ink-muted)]">
                              <span>Enter the 6-digit code we sent to your email.</span>
                              <button
                                type="button"
                                className="link-button text-2xs disabled:text-[var(--ink-muted)] disabled:no-underline"
                                disabled={resendIn > 0 || busy !== null}
                                onClick={() => void sendEmailOtp()}
                                data-testid="login-resend-email-otp"
                              >
                                {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
                              </button>
                            </div>
                            <p className="mt-1.5 text-2xs leading-5 text-[var(--ink-muted)]" data-testid="email-spam-note">
                              Can&apos;t find the email? Check your spam or junk folder too.
                            </p>
                          </div>
                          <div>
                            <label htmlFor="buyer-email-name" className="eyebrow mb-1.5 block">
                              Display name
                            </label>
                            <input
                              id="buyer-email-name"
                              data-testid="login-email-name"
                              type="text"
                              autoComplete="name"
                              required
                              value={emailName}
                              onChange={(e) => setEmailName(e.target.value)}
                              placeholder="e.g. Aarav Sharma"
                              className="w-full"
                            />
                          </div>
                          <button type="submit" className="btn btn-primary h-10 w-full" disabled={busy !== null} data-testid="login-verify-email">
                            {busy === "email-verify" ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <ArrowRight size={14} strokeWidth={1.5} />}
                            {busy === "email-verify" ? "Verifying…" : "Verify & continue"}
                          </button>
                        </form>
                      )
                    ) : null}

                    {showSms ? (
                      !smsSent ? (
                        <form onSubmit={sendSmsOtp} className="space-y-3" data-testid="sms-otp-form">
                          <div>
                            <label htmlFor="buyer-phone" className="eyebrow mb-1.5 block">
                              Mobile number (SMS OTP)
                            </label>
                            <input
                              id="buyer-phone"
                              data-testid="login-phone"
                              type="tel"
                              inputMode="tel"
                              autoComplete="tel"
                              required
                              value={phone}
                              onChange={(e) => setPhone(e.target.value)}
                              placeholder="+91 98000 00001"
                              className="w-full font-mono tabular-nums"
                            />
                            <p className="mt-1.5 text-xs text-[var(--ink-muted)]">Indian 10-digit numbers are normalized to +91.</p>
                          </div>
                          <button type="submit" className="btn h-10 w-full" disabled={busy !== null} data-testid="login-send-otp">
                            {busy === "sms-send" ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <KeyRound size={14} strokeWidth={1.5} />}
                            {busy === "sms-send" ? "Sending OTP…" : "Send SMS OTP"}
                          </button>
                        </form>
                      ) : (
                        <form onSubmit={verifySmsOtp} className="space-y-4" data-testid="sms-otp-verify-form">
                          <div className="flex items-center justify-between gap-2 rounded border border-[var(--hairline)] bg-[var(--canvas)] px-3 py-2">
                            <div className="min-w-0">
                              <div className="eyebrow">OTP sent to</div>
                              <div className="truncate font-mono text-[13px] tabular-nums">{phone}</div>
                            </div>
                            <button
                              type="button"
                              className="link-button text-xs"
                              onClick={() => {
                                setSmsSent(false);
                                setSmsDevOtp(null);
                                setSmsCode("");
                                setError(null);
                              }}
                            >
                              Change
                            </button>
                          </div>
                          {smsDevOtp ? (
                            <div className="info-banner" role="status">
                              <span>
                                Local development OTP:{" "}
                                <strong className="font-mono tracking-widest tabular-nums" data-testid="dev-otp">
                                  {smsDevOtp}
                                </strong>
                              </span>
                            </div>
                          ) : null}
                          <div>
                            <label htmlFor="buyer-otp" className="eyebrow mb-1.5 block">
                              6-digit code
                            </label>
                            <OtpSlots
                              id="buyer-otp"
                              testId="login-otp"
                              value={smsCode}
                              onChange={setSmsCode}
                              focused={smsFocused}
                              onFocus={() => setSmsFocused(true)}
                              onBlur={() => setSmsFocused(false)}
                            />
                          </div>
                          <div>
                            <label htmlFor="buyer-name" className="eyebrow mb-1.5 block">
                              Display name
                            </label>
                            <input
                              id="buyer-name"
                              data-testid="login-name"
                              type="text"
                              autoComplete="name"
                              required
                              value={smsName}
                              onChange={(e) => setSmsName(e.target.value)}
                              placeholder="e.g. Aarav Sharma"
                              className="w-full"
                            />
                          </div>
                          <button type="submit" className="btn btn-primary h-10 w-full" disabled={busy !== null} data-testid="login-verify">
                            {busy === "sms-verify" ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <ArrowRight size={14} strokeWidth={1.5} />}
                            {busy === "sms-verify" ? "Verifying…" : "Verify & continue"}
                          </button>
                        </form>
                      )
                    ) : null}

                    {emailEnabled && smsEnabled ? (
                      <button
                        type="button"
                        className="link-button mx-auto block text-xs"
                        onClick={() => switchOtpMethod(otpMethod === "email" ? "sms" : "email")}
                        data-testid="otp-method-toggle"
                      >
                        {otpMethod === "email" ? "Use phone SMS OTP instead" : "Use Email OTP instead"}
                      </button>
                    ) : null}
                  </div>
                )
              ) : (
                <form onSubmit={(e) => staffLogin(e, tab)} className="space-y-4">
                  <div>
                    <label htmlFor={`${tab}-email`} className="eyebrow mb-1.5 block">
                      Work email
                    </label>
                    <input
                      id={`${tab}-email`}
                      data-testid={`${tab}-email`}
                      type="email"
                      autoComplete="username"
                      required
                      value={staffEmail}
                      onChange={(e) => setStaffEmail(e.target.value)}
                      placeholder={tab === "mediator" ? "owner@arclight.test" : "admin@mirex.test"}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label htmlFor={`${tab}-password`} className="eyebrow mb-1.5 block">
                      Password
                    </label>
                    <input
                      id={`${tab}-password`}
                      data-testid={`${tab}-password`}
                      type="password"
                      autoComplete="current-password"
                      required
                      value={staffPassword}
                      onChange={(e) => setStaffPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full"
                    />
                  </div>
                  <button type="submit" className="btn btn-primary h-10 w-full" disabled={busy !== null} data-testid={`${tab}-submit`}>
                    {busy === "staff" ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Lock size={14} strokeWidth={1.5} />}
                    {busy === "staff" ? "Signing in…" : tab === "mediator" ? "Open mediator desk" : "Open admin console"}
                  </button>
                  <p className="text-xs leading-5 text-[var(--ink-muted)]">
                    {tab === "mediator"
                      ? "Demo: owner@arclight.test / Mediator#12345 (or verifier@ / payout@ for role-scoped access)."
                      : "Demo: admin@mirex.test / Admin#12345."}
                  </p>
                </form>
              )}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
            <span>Invite link from your mediator? Open it and sign in with Google or Email OTP.</span>
            <Link href="/" className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)] no-underline hover:text-[var(--ink)]">
              <ArrowLeft size={12} strokeWidth={1.5} />
              Back to home
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
