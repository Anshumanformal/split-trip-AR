"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { useBreadcrumbs } from "@/components/AppShell";
import TripView from "@/components/TripView";
import { Alert } from "@/components/ui/Primitives";
import { ownerApi } from "@/lib/tripApi";
import { historySettled } from "@/components/ui/Modal";
import { rememberTrip } from "@/lib/recent";

function OwnerTrip() {
  const params = useSearchParams();
  const id = params.get("id");
  const [importedNotice] = useState(() => (params.get("imported") ? "Trip imported successfully." : null));
  const [name, setName] = useState("Trip");
  const { session } = useRequireAuth();
  const router = useRouter();
  const api = useMemo(() => (id ? ownerApi(id) : null), [id]);
  useBreadcrumbs([{ label: "My Trips", href: "/trips/" }, { label: name }]);

  useEffect(() => { if (session && id) rememberTrip(id); }, [session, id]);

  useEffect(() => {
    // Drop ?imported=1 so a page refresh doesn't repeat the success message.
    if (importedNotice && id) window.history.replaceState(null, "", `?id=${encodeURIComponent(id)}`);
  }, [importedNotice, id]);

  if (!session) return <div className="loading">Loading…</div>;
  if (!api) return <Alert kind="error">Missing trip id.</Alert>;

  return <TripView api={api} initialNotice={importedNotice} onLoaded={setName} onDeleted={() => historySettled().then(() => router.replace("/trips/"))} />;
}

export default function Page() {
  return (
    <Suspense fallback={<div className="loading">Loading…</div>}>
      <OwnerTrip />
    </Suspense>
  );
}
