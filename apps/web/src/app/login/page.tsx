"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, KeyRound, Loader2, Lock, Mail, ShieldCheck } from "lucide-react";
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

function GoogleGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none">
      <path
        d="M21.6 12.23c0-.68-.06-1.33-.18-1.95H12v3.69h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.33 2.98-7.27Z"
        fill="currentColor"
      />
      <path
        d="M12 22c2.7 0 4.96-.9 6.62-2.5l-3.24-2.51c-.9.6-2.05.96-3.38.96-2.6 0-4.8-1.76-5.59-4.12H3.06v2.59A10 10 0 0 0 12 22Z"
        fill="currentColor"
        opacity="0.78"
      />
      <path
        d="M6.41 13.83A6 6 0 0 1 6.1 12c0-.64.11-1.25.31-1.83V7.58H3.06A10 10 0 0 0 2 12c0 1.61.39 3.14 1.06 4.42l3.35-2.59Z"
        fill="currentColor"
        opacity="0.55"
      />
      <path
        d="M12 6.05c1.47 0 2.79.5 3.83 1.5l2.87-2.87C16.95 3.05 14.7 2 12 2a10 10 0 0 0-8.94 5.58l3.35 2.59C7.2 7.81 9.4 6.05 12 6.05Z"
        fill="currentColor"
        opacity="0.9"
      />
    </svg>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("buyer");
  const [next, setNext] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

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

  // Phone/SMS OTP state (dormant unless AUTH_ENABLE_SMS_OTP=true)
  const [phone, setPhone] = useState("");
  const [smsSent, setSmsSent] = useState(false);
  const [smsCode, setSmsCode] = useState("");
  const [smsName, setSmsName] = useState("");
  const [smsDevOtp, setSmsDevOtp] = useState<string | null>(null);

  // Staff state
  const [staffEmail, setStaffEmail] = useState("");
  const [staffPassword, setStaffPassword] = useState("");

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
    window.location.href = `${API_BASE}/api/auth/google/start?next=${encodeURIComponent(next || "/deals")}`;
  };

  const sendEmailOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy("email-send");
    try {
      const res = await authApi.requestEmailOtp(email.trim());
      setEmail(res.email || email.trim());
      setEmailSent(true);
      setEmailDevOtp(res.dev_otp || null);
      setEmailCode("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const verifyEmailOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy("email-verify");
    try {
      const res = await authApi.verifyEmailOtp(email.trim(), emailCode.trim(), emailName.trim() || undefined);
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

  const sendSmsOtp = async (e: FormEvent) => {
    e.preventDefault();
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
    setBusy("sms-verify");
    try {
      const res = await authApi.verifyOtp(phone.trim(), smsCode.trim(), smsName.trim() || undefined);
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
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-[420px]">
        <div className="mb-6">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded border border-[var(--accent)] bg-[rgba(34,211,238,0.08)] text-[var(--accent)]">
              <ShieldCheck size={17} strokeWidth={1.5} />
            </div>
            <div>
              <div className="text-lg font-semibold leading-6 tracking-tight">MIREX</div>
              <div className="eyebrow">VFinite · Deal reconciliation desk</div>
            </div>
          </div>
          <p className="mt-4 text-[13px] leading-5 text-[var(--ink-secondary)]">
            Proof-verified deal tracking and payout reconciliation for mediators. Mirex never holds buyer refunds; all payouts settle off-platform.
          </p>
        </div>

        <div className="hairline-card overflow-hidden">
          <div className="grid grid-cols-3 border-b border-[var(--hairline)]" role="tablist" aria-label="Sign in as">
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
                className="relative px-3 py-3 text-[13px] font-medium transition-colors"
                style={{
                  color: tab === key ? "var(--ink)" : "var(--ink-muted)",
                  background: tab === key ? "var(--elevated)" : "transparent",
                }}
              >
                {label}
                {tab === key ? <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]" aria-hidden="true" /> : null}
              </button>
            ))}
          </div>

          <div className="p-5">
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
                  <div className="skeleton h-10 w-full" />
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
                        className="btn btn-primary h-10 w-full"
                        onClick={() => void googleLogin()}
                        disabled={busy !== null || (!config.google_oauth_configured && !config.google_dev_mode)}
                        data-testid="google-login-button"
                      >
                        {busy === "google" ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <GoogleGlyph />}
                        {busy === "google" ? "Connecting to Google…" : "Continue with Google"}
                      </button>
                      {config.google_dev_mode ? (
                        <p className="mt-1.5 text-center text-2xs text-[var(--ink-muted)]" data-testid="google-dev-note">
                          Local dev double: server-side Google identity {config.google_dev_email || "google-demo@mirex.test"}
                        </p>
                      ) : !config.google_oauth_configured ? (
                        <p className="mt-1.5 text-center text-2xs text-[var(--ink-muted)]">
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
                            className="w-full"
                          />
                          <p className="mt-1.5 text-xs text-[var(--ink-muted)]">
                            We email a one-time 6-digit code. No phone number or SMS is required.
                          </p>
                        </div>
                        <button type="submit" className="btn w-full" disabled={busy !== null} data-testid="login-send-email-otp">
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
                            }}
                          >
                            Change
                          </button>
                        </div>
                        {emailDevOtp ? (
                          <div className="info-banner" role="status">
                            <span>
                              Local development OTP:{" "}
                              <strong className="font-mono tracking-widest tabular-nums" data-testid="dev-otp">
                                {emailDevOtp}
                              </strong>
                            </span>
                          </div>
                        ) : null}
                        <div>
                          <label htmlFor="buyer-email-otp" className="eyebrow mb-1.5 block">
                            6-digit code
                          </label>
                          <input
                            id="buyer-email-otp"
                            data-testid="login-email-otp"
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            pattern="[0-9]{4,10}"
                            required
                            value={emailCode}
                            onChange={(e) => setEmailCode(e.target.value)}
                            placeholder="••••••"
                            className="w-full font-mono text-lg tracking-[0.35em] tabular-nums"
                          />
                        </div>
                        <div>
                          <label htmlFor="buyer-email-name" className="eyebrow mb-1.5 block">
                            Display name <span className="normal-case tracking-normal text-[var(--ink-muted)]">(optional)</span>
                          </label>
                          <input
                            id="buyer-email-name"
                            data-testid="login-email-name"
                            type="text"
                            autoComplete="name"
                            value={emailName}
                            onChange={(e) => setEmailName(e.target.value)}
                            placeholder="e.g. Aarav Sharma"
                            className="w-full"
                          />
                        </div>
                        <button type="submit" className="btn btn-primary w-full" disabled={busy !== null} data-testid="login-verify-email">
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
                        <button type="submit" className="btn w-full" disabled={busy !== null} data-testid="login-send-otp">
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
                          <input
                            id="buyer-otp"
                            data-testid="login-otp"
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            pattern="[0-9]{4,10}"
                            required
                            value={smsCode}
                            onChange={(e) => setSmsCode(e.target.value)}
                            placeholder="••••••"
                            className="w-full font-mono text-lg tracking-[0.35em] tabular-nums"
                          />
                        </div>
                        <div>
                          <label htmlFor="buyer-name" className="eyebrow mb-1.5 block">
                            Display name <span className="normal-case tracking-normal text-[var(--ink-muted)]">(optional)</span>
                          </label>
                          <input
                            id="buyer-name"
                            data-testid="login-name"
                            type="text"
                            autoComplete="name"
                            value={smsName}
                            onChange={(e) => setSmsName(e.target.value)}
                            placeholder="e.g. Aarav Sharma"
                            className="w-full"
                          />
                        </div>
                        <button type="submit" className="btn btn-primary w-full" disabled={busy !== null} data-testid="login-verify">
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
                <button type="submit" className="btn btn-primary w-full" disabled={busy !== null} data-testid={`${tab}-submit`}>
                  {busy === "staff" ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Lock size={14} strokeWidth={1.5} />}
                  {busy === "staff" ? "Signing in…" : tab === "mediator" ? "Open mediator desk" : "Open admin console"}
                </button>
                <p className="text-xs text-[var(--ink-muted)]">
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
          <span className="font-mono tabular-nums">mirex.vfinite.com</span>
        </div>
      </div>
    </main>
  );
}
