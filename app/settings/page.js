"use client";

import { useRouter } from "next/navigation";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { supabase } from "@/lib/supabase";
import { useBreadcrumbs } from "@/components/AppShell";
import Icon from "@/components/ui/Icon";
import { Avatar } from "@/components/ui/Primitives";
import { useTheme } from "@/components/ui/Theme";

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
          <div className="card-header"><div><h2>Profile</h2><p>The account you sign in with.</p></div></div>
          <div className="row" style={{ gap: "var(--space-4)" }}>
            <Avatar name={user.email} size="lg" tone={0} />
            <div className="grow">
              <div className="strong truncate">{user.email}</div>
              {created && <div className="small muted">Member since {created}</div>}
            </div>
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
