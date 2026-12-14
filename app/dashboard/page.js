"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// The app-wide dashboard was retired: analytics live inside each trip. Keep old links working.
export default function DashboardRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace("/trips/"); }, [router]);
  return <div className="loading">Loading…</div>;
}
