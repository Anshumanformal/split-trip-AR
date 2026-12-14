"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import TripView from "@/components/TripView";
import { ownerApi } from "@/lib/tripApi";

function OwnerTrip() {
  const params = useSearchParams();
  const id = params.get("id");
  const [importedNotice] = useState(() => (params.get("imported") ? "Trip imported successfully." : null));
  const { session, loading } = useAuth();
  const router = useRouter();
  const api = useMemo(() => (id ? ownerApi(id) : null), [id]);

  useEffect(() => {
    if (!loading && !session) router.replace("/");
  }, [loading, session, router]);

  useEffect(() => {
    // Drop ?imported=1 so a page refresh doesn't repeat the success message.
    if (importedNotice && id) window.history.replaceState(null, "", `?id=${encodeURIComponent(id)}`);
  }, [importedNotice, id]);

  if (!session) return <div className="loading">Loading…</div>;
  if (!api) return <p className="alert alert-error">Missing trip id.</p>;

  return (
    <div className="stack-lg">
      <Link href="/dashboard/" className="back">← All trips</Link>
      <TripView api={api} initialNotice={importedNotice} onDeleted={() => router.replace("/dashboard/")} />
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<div className="loading">Loading…</div>}>
      <OwnerTrip />
    </Suspense>
  );
}
