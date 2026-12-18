"use client";

import { Suspense, useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import TripView from "@/components/TripView";
import ConfigMissing from "@/components/ConfigMissing";
import { EmptyState } from "@/components/ui/Primitives";
import { publicApi } from "@/lib/tripApi";
import { isConfigured } from "@/lib/supabase";
import { rememberLink } from "@/lib/recent";

// Public page opened from a trip's share link. No sign-in required.
function SharedTrip() {
  const token = useSearchParams().get("token");
  const api = useMemo(() => (token ? publicApi(token) : null), [token]);
  const remember = useCallback((name, permission, tripId) => rememberLink(token, name, permission, tripId), [token]);

  if (!isConfigured) return <ConfigMissing />;
  if (!api) return <div className="card narrow"><EmptyState icon="link" title="Can't open this trip">This link is missing its trip code.</EmptyState></div>;
  return <TripView api={api} onLoaded={remember} />;
}

export default function Page() {
  return (
    <Suspense fallback={<div className="loading">Loading…</div>}>
      <SharedTrip />
    </Suspense>
  );
}
