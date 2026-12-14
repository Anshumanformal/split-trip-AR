"use client";

import { createContext, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "./AuthProvider";
import { supabase } from "@/lib/supabase";
import Icon from "./ui/Icon";
import Menu from "./ui/Menu";
import { Avatar } from "./ui/Primitives";
import { displayName } from "@/lib/profile";
import { useTheme } from "./ui/Theme";

// Pages set their breadcrumb trail, e.g. [{label:"My Trips", href:"/trips/"}, {label:"Goa"}].
const CrumbContext = createContext(() => {});
export const useBreadcrumbs = (crumbs) => {
  const set = useContext(CrumbContext);
  const key = JSON.stringify(crumbs);
  useEffect(() => {
    set(JSON.parse(key));
  }, [key, set]);
};

const NAV = [
  { href: "/dashboard/", label: "Dashboard", icon: "home", match: (p) => p.startsWith("/dashboard") },
  { href: "/trips/", label: "My Trips", icon: "map", match: (p) => p.startsWith("/trips") || p.startsWith("/trip/") },
];
const SIDEBAR_KEY = "splittrip-sidebar";

export function ThemeMenuItems({ close }) {
  const { theme, setTheme } = useTheme();
  return [["light", "Light", "sun"], ["dark", "Dark", "moon"], ["system", "System", "monitor"]].map(([v, label, icon]) => (
    <button key={v} role="menuitemradio" aria-checked={theme === v} className="menu-item" onClick={() => { setTheme(v); close(); }}>
      <Icon name={icon} /> {label}
    </button>
  ));
}

function ThemeButton() {
  const { resolved } = useTheme();
  return (
    <Menu label="Theme" trigger={(p) => (
      <button {...p} className="icon-btn" aria-label="Change theme" title="Theme">
        <Icon name={resolved === "dark" ? "moon" : "sun"} />
      </button>
    )}>
      {(close) => <ThemeMenuItems close={close} />}
    </Menu>
  );
}

function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">₹</span>
      <span className="brand-text">SplitTripAR</span>
    </span>
  );
}

function PublicHeader({ shared }) {
  return (
    <header className="public-header">
      <div className="public-header-inner">
        <Link href="/" className="brand" aria-label="SplitTripAR home"><Brand /></Link>
        <div className="row">
          <ThemeButton />
          {shared && <Link href="/" className="btn btn-secondary btn-sm">Create your own trip</Link>}
        </div>
      </div>
    </header>
  );
}

export default function AppShell({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading } = useAuth();
  const [crumbs, setCrumbs] = useState([]);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    try { setCollapsed(localStorage.getItem(SIDEBAR_KEY) === "1"); } catch {}
  }, []);
  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (ev) => ev.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);

  const isPublic = pathname === "/" || pathname.startsWith("/t/") || pathname === "/t";
  if (!isPublic && loading) return <div className="loading">Loading…</div>;
  if (isPublic || !user) {
    return (
      <>
        <PublicHeader shared={pathname.startsWith("/t")} />
        <main id="main" className={pathname === "/" ? "" : "page"}>{children}</main>
      </>
    );
  }

  function toggleCollapsed() {
    setCollapsed((c) => {
      try { localStorage.setItem(SIDEBAR_KEY, c ? "0" : "1"); } catch {}
      return !c;
    });
  }

  async function signOut() {
    await supabase.auth.signOut();
    router.replace("/");
  }

  const email = user.email || "";
  const name = displayName(user);
  return (
    <CrumbContext.Provider value={setCrumbs}>
      <a href="#main" className="sr-only">Skip to content</a>
      <div className="app">
        {drawer && <div className="sidebar-scrim" onClick={() => setDrawer(false)} />}
        <aside className={`sidebar ${collapsed ? "collapsed" : ""} ${drawer ? "open" : ""}`} aria-label="Main navigation">
          <div className="sidebar-head">
            <Link href="/dashboard/" aria-label="SplitTripAR dashboard"><Brand /></Link>
            <button className="icon-btn collapse-toggle" onClick={toggleCollapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
              <Icon name="sidebar" />
            </button>
          </div>
          <nav className="nav">
            <div className="nav-label eyebrow">Workspace</div>
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="nav-link" aria-current={n.match(pathname) ? "page" : undefined} title={collapsed ? n.label : undefined}>
                <Icon name={n.icon} /> <span className="nav-text">{n.label}</span>
              </Link>
            ))}
            <div className="nav-label eyebrow">Account</div>
            <Link href="/settings/" className="nav-link" aria-current={pathname.startsWith("/settings") ? "page" : undefined} title={collapsed ? "Profile & Settings" : undefined}>
              <Icon name="settings" /> <span className="nav-text">Profile &amp; Settings</span>
            </Link>
          </nav>
          <div className="sidebar-foot">
            <button className="nav-link btn-reset" onClick={signOut} title={collapsed ? "Sign out" : undefined}>
              <Icon name="logout" /> <span className="nav-text">Sign out</span>
            </button>
          </div>
        </aside>

        <div className="app-main">
          <header className="topbar">
            <button className="icon-btn menu-toggle" aria-label="Open navigation" onClick={() => setDrawer(true)}><Icon name="menu" /></button>
            <nav className="crumbs truncate" aria-label="Breadcrumb">
              {crumbs.map((c, i) => (
                <span key={i} className="row" style={{ gap: "var(--space-2)", minWidth: 0 }}>
                  {i > 0 && <Icon name="chevronRight" size={14} />}
                  {c.href && i < crumbs.length - 1
                    ? <Link href={c.href}>{c.label}</Link>
                    : <span className="truncate" aria-current={i === crumbs.length - 1 ? "page" : undefined}>{c.label}</span>}
                </span>
              ))}
            </nav>
            <div className="topbar-actions">
              <ThemeButton />
              <Menu label="Account" trigger={(p) => (
                <button {...p} className="icon-btn" style={{ width: "auto", padding: 2, borderRadius: 999 }} aria-label="Account menu">
                  <Avatar name={name} tone={0} />
                </button>
              )}>
                {(close) => (
                  <>
                    <div className="menu-head">
                      <div className="xs muted">Signed in as</div>
                      <div className="strong truncate small">{name}</div>
                      {name !== email && <div className="xs muted truncate">{email}</div>}
                    </div>
                    <div className="menu-sep" />
                    <Link href="/settings/" className="menu-item" onClick={close}><Icon name="settings" /> Profile &amp; Settings</Link>
                    <button className="menu-item" onClick={signOut}><Icon name="logout" /> Sign out</button>
                  </>
                )}
              </Menu>
            </div>
          </header>
          <main id="main" className="page">{children}</main>
        </div>
      </div>
    </CrumbContext.Provider>
  );
}
