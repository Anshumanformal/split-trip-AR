"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";

// Only same-origin relative paths are allowed as post-sign-in destinations (no open redirects).
export function safeNext(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  return value;
}

export function useRequireAuth() {
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (auth.loading || auth.session) return;
    // pathname excludes basePath, so it can be passed straight back to router.replace after sign-in.
    const dest = pathname + window.location.search;
    router.replace(safeNext(dest) && dest !== "/" ? `/?next=${encodeURIComponent(dest)}` : "/");
  }, [auth.loading, auth.session, router, pathname]);
  return auth;
}
