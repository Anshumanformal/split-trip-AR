"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AuthForms from "@/components/AuthForms";
import ConfigMissing from "@/components/ConfigMissing";
import { useAuth } from "@/components/AuthProvider";
import Icon from "@/components/ui/Icon";
import { isConfigured } from "@/lib/supabase";
import { safeNext } from "@/lib/useRequireAuth";
import RecentLinks from "@/components/RecentLinks";

const FEATURES = [
  ["scale", "Split equally or by exact amounts", "Handle shared dinners and one-off costs in the same trip."],
  ["link", "Share a link, no sign-up needed", "Give friends Editable or Readonly access. Revoke any time."],
  ["checkCircle", "Know exactly who owes whom", "Live balances with the fewest payments needed to settle up."],
];

export default function Home() {
  const { session, loading, recoveryLink, clearRecoveryLink } = useAuth();
  const router = useRouter();
  // While resetting a password the user is briefly signed in; don't navigate away until done.
  const [recovering, setRecovering] = useState(false);
  const holding = recovering || recoveryLink;

  useEffect(() => {
    if (!session || holding) return;
    const next = safeNext(new URLSearchParams(window.location.search).get("next"));
    router.replace(next || "/trips/");
  }, [session, holding, router]);

  if (!isConfigured) return <div className="page"><ConfigMissing /></div>;
  if (loading || (session && !holding)) return <div className="loading">Loading…</div>;

  return (
    <div className="landing">
      <div>
        <span className="badge badge-primary" style={{ marginBottom: "var(--space-4)" }}>Trip expense manager</span>
        <h1>Split trip expenses, without the maths.</h1>
        <p className="lead">
          Create a trip, share one link with your friends, and everyone adds what they paid. SplitTripAR shows who spent
          what and exactly who owes whom.
        </p>
        <ul className="feature-list">
          {FEATURES.map(([icon, title, text]) => (
            <li key={title}>
              <span className="feature-icon"><Icon name={icon} /></span>
              <div><strong>{title}</strong><span>{text}</span></div>
            </li>
          ))}
        </ul>
        <RecentLinks />
      </div>
      <AuthForms
        initialView={recoveryLink ? "newpass" : "signin"}
        onRecoveringChange={(v) => {
          setRecovering(v);
          if (!v) clearRecoveryLink();
        }}
      />
    </div>
  );
}
