"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "./AuthProvider";
import { supabase } from "@/lib/supabase";

export default function Header() {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const isPublic = pathname.startsWith("/t");

  async function signOut() {
    await supabase.auth.signOut();
    router.replace("/");
  }

  return (
    <header className="header">
      <div className="header-inner">
        <Link href={user ? "/dashboard/" : "/"} className="brand">
          <span className="brand-logo">₹</span> SplitTripAR
        </Link>
        {user && !isPublic ? (
          <div className="header-user">
            <span className="muted hide-sm">{user.email}</span>
            <button className="btn btn-ghost btn-sm" onClick={signOut}>Sign out</button>
          </div>
        ) : isPublic ? (
          <Link href="/" className="btn btn-ghost btn-sm">Create your own trip</Link>
        ) : null}
      </div>
    </header>
  );
}
