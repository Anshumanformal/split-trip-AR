"use client";

import { Suspense, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import TripView from "@/components/TripView";
import ConfigMissing from "@/components/ConfigMissing";
import { publicApi } from "@/lib/tripApi";
import { isConfigured } from "@/lib/supabase";

// Public page opened from a trip's share link. No sign-in required.
function SharedTrip() {
  const token = useSearchParams().get("token");
  const api = useMemo(() => (token ? publicApi(token) : null), [token]);

  if (!isConfigured) return <ConfigMissing />;
  if (!api) return <p className="alert alert-error">This link is missing its trip code.</p>;
  return <TripView api={api} />;
}

export default function Page() {
  return (
    <Suspense fallback={<div className="loading">Loading…</div>}>
      <SharedTrip />
    </Suspense>
  );
}
