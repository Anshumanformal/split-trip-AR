"use client";

import { useEffect, useState } from "react";
import { supabase, appUrl, check } from "@/lib/supabase";

const MAX_OTP_ATTEMPTS = 3;

function passwordError(pw, confirm) {
  if (pw.length < 8) return "Password must be at least 8 characters.";
  if (pw !== confirm) return "Passwords do not match.";
  return null;
}

function formatMs(ms) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

export default function AuthForms({ initialView = "signin", onRecoveringChange }) {
  const [view, setView] = useState(initialView);
  const [msg, setMsg] = useState(null); // { text, kind: "error" | "ok" }
  const [busy, setBusy] = useState(false);
  const [lockUntil, setLockUntil] = useState(null);
  const [now, setNow] = useState(() => Date.now());

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [otp, setOtp] = useState("");

  useEffect(() => setView(initialView), [initialView]);

  useEffect(() => {
    if (!lockUntil) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [lockUntil]);

  const locked = lockUntil !== null && lockUntil > now;

  function go(next) {
    setView(next);
    setMsg(null);
    setLockUntil(null);
    setPassword("");
    setConfirm("");
    setOtp("");
  }

  const error = (text) => setMsg({ text, kind: "error" });
  const ok = (text) => setMsg({ text, kind: "ok" });

  function handle(fn) {
    return async (ev) => {
      ev.preventDefault();
      setBusy(true);
      try {
        await fn();
      } catch (e) {
        error(e.message || String(e));
      } finally {
        setBusy(false);
      }
    };
  }

  // Server-side lock check (3 invalid OTPs => 5 minute lock on sign-in and reset).
  async function isLocked() {
    const until = check(await supabase.rpc("otp_status", { p_email: email.trim() }));
    if (until) {
      setMsg(null);
      setNow(Date.now());
      setLockUntil(new Date(until).getTime());
      return true;
    }
    setLockUntil(null);
    return false;
  }

  const signIn = handle(async () => {
    // Forgot-password / OTP lockout is disabled for now, so no lock check is needed.
    // if (await isLocked()) return;
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (err) return error(err.message === "Invalid login credentials" ? "Incorrect email or password." : err.message);
  });

  const signUp = handle(async () => {
    const pwErr = passwordError(password, confirm);
    if (pwErr) return error(pwErr);
    const { data, error: err } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { emailRedirectTo: appUrl("/") },
    });
    if (err) return error(err.message);
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      go("signin");
      return error("An account with this email already exists. Please sign in.");
    }
    if (data.session) return; // signed in immediately

    // No session returned: try signing in straight away.
    const { error: signInErr } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (!signInErr) return;
    go("signin");
    if (/confirm/i.test(signInErr.message)) {
      console.warn('Sign-up needs email confirmation. To sign in immediately, turn off "Confirm email" in Supabase → Authentication → Providers → Email.');
      return ok("Check your email to confirm your account, then sign in.");
    }
    error(signInErr.message);
  });

  /* ---- Forgot password (disabled for now — kept for later) ----
  async function sendOtp() {
    if (await isLocked()) return false;
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: appUrl("/") });
    if (err) {
      error(err.message);
      return false;
    }
    return true;
  }

  const forgot = handle(async () => {
    if (!(await sendOtp())) return;
    go("otp");
    ok(`We sent a code to ${email.trim()}. Check your inbox (and spam).`);
  });

  const resend = handle(async () => {
    if (await sendOtp()) ok("A new code has been sent.");
  });

  const verify = handle(async () => {
    const pwErr = passwordError(password, confirm);
    if (pwErr) return error(pwErr);
    if (await isLocked()) return;

    onRecoveringChange?.(true);
    const { error: err } = await supabase.auth.verifyOtp({ email: email.trim(), token: otp.trim(), type: "recovery" });
    if (err) {
      onRecoveringChange?.(false);
      setOtp("");
      const data = check(await supabase.rpc("otp_register_failure", { p_email: email.trim() }));
      if (data.locked_until) {
        setMsg(null);
        setNow(Date.now());
        return setLockUntil(new Date(data.locked_until).getTime());
      }
      const left = MAX_OTP_ATTEMPTS - data.failures;
      return error(`Invalid or expired code. ${left} attempt${left === 1 ? "" : "s"} left.`);
    }

    const { error: updErr } = await supabase.auth.updateUser({ password });
    if (updErr) {
      // The code was valid and the user is now authenticated; let them pick another password.
      setView("newpass");
      setPassword("");
      setConfirm("");
      return error(updErr.message);
    }
    await supabase.rpc("otp_clear");
    onRecoveringChange?.(false);
  });

  const setNewPassword = handle(async () => {
    const pwErr = passwordError(password, confirm);
    if (pwErr) return error(pwErr);
    const { error: err } = await supabase.auth.updateUser({ password });
    if (err) return error(err.message);
    await supabase.rpc("otp_clear");
    window.history.replaceState(null, "", window.location.pathname);
    onRecoveringChange?.(false);
  });
  ---- end forgot password ---- */

  const emailField = (
    <label className="field">
      <span>Email</span>
      <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
    </label>
  );
  const newPasswordFields = (
    <>
      <label className="field">
        <span>New password <small className="muted">(min 8 characters)</small></span>
        <input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <label className="field">
        <span>Confirm password</span>
        <input type="password" required minLength={8} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </label>
    </>
  );

  return (
    <div className="card auth-card">
      {(view === "signin" || view === "signup") && (
        <div style={{ marginBottom: "var(--space-5)" }}>
          <h2>{view === "signin" ? "Welcome back" : "Create your account"}</h2>
          <p className="muted small">{view === "signin" ? "Sign in to manage your trips." : "Start splitting trip expenses in seconds."}</p>
        </div>
      )}
      {(view === "signin" || view === "signup") && (
        <div className="segmented">
          <button type="button" className={view === "signin" ? "active" : ""} onClick={() => go("signin")}>Sign in</button>
          <button type="button" className={view === "signup" ? "active" : ""} onClick={() => go("signup")}>Sign up</button>
        </div>
      )}

      {view === "signin" && (
        <form onSubmit={signIn} className="stack">
          {emailField}
          <label className="field">
            <span>Password</span>
            <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button className="btn btn-primary" disabled={busy || locked}>{busy ? "Signing in…" : "Sign in"}</button>
          {/* Forgot password is disabled for now — the flow below is kept for later.
          <button type="button" className="btn-link small" style={{ alignSelf: "center" }} onClick={() => go("forgot")}>Forgot password?</button>
          */}
        </form>
      )}

      {view === "signup" && (
        <form onSubmit={signUp} className="stack">
          {emailField}
          {newPasswordFields}
          <button className="btn btn-primary" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
        </form>
      )}

      {/* ---- Forgot password views (disabled for now — kept for later) ----
      {view === "forgot" && (
        <form onSubmit={forgot} className="stack">
          <h2>Reset password</h2>
          <p className="muted">We&apos;ll email you a one-time code.</p>
          {emailField}
          <button className="btn btn-primary" disabled={busy || locked}>{busy ? "Sending…" : "Send code"}</button>
          <button type="button" className="btn-link" onClick={() => go("signin")}>Back to sign in</button>
        </form>
      )}

      {view === "otp" && (
        <form onSubmit={verify} className="stack">
          <h2>Enter code</h2>
          <p className="muted">After 3 wrong codes, sign-in and reset are locked for 5 minutes.</p>
          <label className="field">
            <span>One-time code</span>
            <input
              className="otp-input" inputMode="numeric" pattern="[0-9]{6,10}" maxLength={10} required
              autoComplete="one-time-code" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
            />
          </label>
          {newPasswordFields}
          <button className="btn btn-primary" disabled={busy || locked}>{busy ? "Verifying…" : "Reset password"}</button>
          <div className="row between">
            <button type="button" className="btn-link" onClick={resend} disabled={busy || locked}>Resend code</button>
            <button type="button" className="btn-link" onClick={() => go("signin")}>Back to sign in</button>
          </div>
        </form>
      )}

      {view === "newpass" && (
        <form onSubmit={setNewPassword} className="stack">
          <h2>Set a new password</h2>
          {newPasswordFields}
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
        </form>
      )}
      ---- end forgot password views ---- */}

      {lockUntil !== null && (
        <p className={`alert ${locked ? "alert-error" : "alert-ok"}`}>
          {locked
            ? `Too many invalid codes. This account is locked. Try again in ${formatMs(lockUntil - now)}.`
            : "You can try again now."}
        </p>
      )}
      {msg && <p className={`alert ${msg.kind === "ok" ? "alert-ok" : "alert-error"}`}>{msg.text}</p>}
    </div>
  );
}
