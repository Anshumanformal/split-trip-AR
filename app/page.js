"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AuthForms from "@/components/AuthForms";
import ConfigMissing from "@/components/ConfigMissing";
import { useAuth } from "@/components/AuthProvider";
import { isConfigured } from "@/lib/supabase";

export default function Home() {
  const { session, loading, recoveryLink, clearRecoveryLink } = useAuth();
  const router = useRouter();
  // While resetting a password the user is briefly signed in; don't navigate away until done.
  const [recovering, setRecovering] = useState(false);
  const holding = recovering || recoveryLink;

  useEffect(() => {
    if (session && !holding) router.replace("/dashboard/");
  }, [session, holding, router]);

  if (!isConfigured) return <ConfigMissing />;
  if (loading || (session && !holding)) return <div className="loading">Loading…</div>;

  return (
    <div className="hero">
      <div className="hero-text">
        <h1>Split trip expenses, without the maths.</h1>
        <p className="muted">
          Create a trip, share one link with your friends, and everyone adds what they paid. SplitTripAR shows who
          spent what and exactly who owes whom.
        </p>
        <ul className="ticks">
          <li>Split equally or by exact amounts</li>
          <li>Friends add expenses from a link. No sign-up needed.</li>
          <li>Daily and all-time balances with settle-up suggestions</li>
        </ul>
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
