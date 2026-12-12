"use client";

import { Suspense, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import TripView from "@/components/TripView";
import { ownerApi } from "@/lib/tripApi";

function OwnerTrip() {
  const id = useSearchParams().get("id");
  const { session, loading } = useAuth();
  const router = useRouter();
  const api = useMemo(() => (id ? ownerApi(id) : null), [id]);

  useEffect(() => {
    if (!loading && !session) router.replace("/");
  }, [loading, session, router]);

  if (!session) return <div className="loading">Loading…</div>;
  if (!api) return <p className="alert alert-error">Missing trip id.</p>;

  return (
    <div className="stack-lg">
      <Link href="/dashboard/" className="back">← All trips</Link>
      <TripView api={api} onDeleted={() => router.replace("/dashboard/")} />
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
