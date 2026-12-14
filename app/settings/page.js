"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { supabase } from "@/lib/supabase";
import { useBreadcrumbs } from "@/components/AppShell";
import Icon from "@/components/ui/Icon";
import { Avatar } from "@/components/ui/Primitives";
import { useTheme } from "@/components/ui/Theme";
import { useToast } from "@/components/ui/Toast";
import { USERNAME_MAX, displayName, validateProfile } from "@/lib/profile";

function ProfileForm({ user }) {
  const toast = useToast();
  const meta = user.user_metadata || {};
  const [username, setUsername] = useState(meta.username || "");
  const [phone, setPhone] = useState(meta.phone || "");
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setUsername(meta.username || "");
    setPhone(meta.phone || "");
  }, [meta.username, meta.phone]);

  const dirty = username !== (meta.username || "") || phone !== (meta.phone || "");

  async function save(ev) {
    ev.preventDefault();
    const { errors: errs, values } = validateProfile({ username, phone });
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ data: { username: values.username || null, phone: values.phone || null } });
    setBusy(false);
    if (error) return setErrors({ form: error.message });
    setUsername(values.username);
    setPhone(values.phone);
    toast("Profile saved.");
  }

  return (
    <form onSubmit={save} noValidate className="stack">
      <div className="grid-2">
        <label className="field">
          <span>Username <span className="muted">(optional)</span></span>
          <input
            autoComplete="nickname" maxLength={USERNAME_MAX + 10} placeholder="e.g. Asha" value={username}
            aria-invalid={Boolean(errors.username)} onChange={(e) => { setUsername(e.target.value); setErrors({ ...errors, username: null }); }}
          />
          {errors.username ? <span className="field-error"><Icon name="alert" size={12} />{errors.username}</span>
            : <span className="field-hint">Shown instead of your email in the app.</span>}
        </label>
        <label className="field">
          <span>Mobile number <span className="muted">(optional)</span></span>
          <input
            type="tel" inputMode="tel" autoComplete="tel" maxLength={20} placeholder="e.g. +91 98765 43210" value={phone}
            aria-invalid={Boolean(errors.phone)} onChange={(e) => { setPhone(e.target.value); setErrors({ ...errors, phone: null }); }}
          />
          {errors.phone ? <span className="field-error"><Icon name="alert" size={12} />{errors.phone}</span>
            : <span className="field-hint">Only visible to you. Never shared via trip links.</span>}
        </label>
      </div>
      {errors.form && <div className="alert alert-error" role="alert"><Icon name="alert" /><div className="alert-body">{errors.form}</div></div>}
      <div className="row end">
        <button className="btn btn-primary" disabled={busy || !dirty}>{busy && <span className="spinner" />}{busy ? "Saving…" : "Save profile"}</button>
      </div>
    </form>
  );
}

export default function Settings() {
  const { session, user } = useRequireAuth();
  const { theme, setTheme } = useTheme();
  const router = useRouter();
  useBreadcrumbs([{ label: "Profile & Settings" }]);

  if (!session) return <div className="loading">Loading…</div>;

  async function signOut() {
    await supabase.auth.signOut();
    router.replace("/");
  }

  const created = user?.created_at ? new Date(user.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : null;

  return (
    <div className="page-narrow" style={{ margin: "0 auto" }}>
      <div className="page-header">
        <div>
          <h1>Profile &amp; Settings</h1>
          <p className="subtitle">Your account and app preferences.</p>
        </div>
      </div>
      <div className="stack-lg">
        <section className="card">
          <div className="card-header"><div><h2>Profile</h2><p>Your account and optional contact details.</p></div></div>
          <div className="row" style={{ gap: "var(--space-4)" }}>
            <Avatar name={displayName(user)} size="lg" tone={0} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="strong truncate">{displayName(user)}</div>
              <div className="small muted truncate">{user.email}</div>
              {created && <div className="xs muted">Member since {created}</div>}
            </div>
          </div>
          <div style={{ borderTop: "1px solid var(--border)", marginTop: "var(--space-5)", paddingTop: "var(--space-5)" }}>
            <ProfileForm user={user} />
          </div>
        </section>

        <section className="card">
          <div className="card-header"><div><h2>Appearance</h2><p>Choose how SplitTripAR looks on this device.</p></div></div>
          <div className="segmented" role="radiogroup" aria-label="Theme">
            {[["light", "Light", "sun"], ["dark", "Dark", "moon"], ["system", "System", "monitor"]].map(([v, label, icon]) => (
              <button key={v} type="button" role="radio" aria-checked={theme === v} className={theme === v ? "active" : ""} onClick={() => setTheme(v)}>
                <Icon name={icon} size={16} /> {label}
              </button>
            ))}
          </div>
        </section>

        <section className="card">
          <div className="settings-row">
            <div className="settings-text"><strong>Sign out</strong><p>Sign out of SplitTripAR on this device.</p></div>
            <button className="btn btn-secondary" onClick={signOut}><Icon name="logout" size={16} /> Sign out</button>
          </div>
        </section>
      </div>
    </div>
  );
}
