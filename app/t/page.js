"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import TripView from "@/components/TripView";
import ConfigMissing from "@/components/ConfigMissing";
import { EmptyState } from "@/components/ui/Primitives";
import { publicApi } from "@/lib/tripApi";
import { isConfigured } from "@/lib/supabase";
import { rememberLink } from "@/lib/recent";
import { tokenFromLocation } from "@/lib/share";

// Public page opened from a trip's share link (/t/#<token>). No sign-in required.
// The token lives in the URL fragment so it's never sent to a server; old /t/?token= links still
// work and are rewritten to the fragment form so the token leaves the query string.
function readToken() {
  const { search, hash, pathname } = window.location;
  const token = tokenFromLocation(search, hash);
  if (token && new URLSearchParams(search).has("token")) {
    const q = new URLSearchParams(search);
    q.delete("token");
    const rest = q.toString();
    window.history.replaceState(window.history.state, "", `${pathname}${rest ? `?${rest}` : ""}#${encodeURIComponent(token)}`);
  }
  return token;
}

export default function Page() {
  const [token, setToken] = useState(undefined); // undefined until read on the client
  useEffect(() => {
    setToken(readToken());
    const onHash = () => setToken(readToken());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const api = useMemo(() => (token ? publicApi(token) : null), [token]);
  const remember = useCallback((name, permission, tripId) => rememberLink(token, name, permission, tripId), [token]);

  if (!isConfigured) return <ConfigMissing />;
  if (token === undefined) return <div className="loading">Loading…</div>;
  if (!api) return <div className="card narrow"><EmptyState icon="link" title="Can't open this trip">This link is missing its trip code.</EmptyState></div>;
  return <TripView key={token} api={api} onLoaded={remember} />;
}
