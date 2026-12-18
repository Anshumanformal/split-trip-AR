"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Icon from "./ui/Icon";
import { useToast } from "./ui/Toast";
import { forgetLink, recentLinks, rememberLink } from "@/lib/recent";

const openedOn = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

// Share links opened on this device, so friends can get back to a trip without the original message.
// hideTripIds: trips the signed-in user owns (their own links needn't be listed). Renders nothing when empty.
export default function RecentLinks({ hideTripIds = [], className = "" }) {
  const toast = useToast();
  const [links, setLinks] = useState([]);

  useEffect(() => {
    const sync = () => setLinks(recentLinks());
    sync();
    window.addEventListener("splittripar-recent", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("splittripar-recent", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const hidden = new Set(hideTripIds);
  const shown = links.filter((l) => !l.tripId || !hidden.has(l.tripId));
  if (!shown.length) return null;

  function remove(l) {
    forgetLink(l.token);
    toast(`Removed “${l.name}” from this list.`, "ok", {
      action: { label: "Undo", onClick: () => rememberLink(l.token, l.name, l.permission, l.tripId) },
    });
  }

  return (
    <section className={`card recent-section ${className}`} aria-labelledby="recent-links-title">
      <div className="row" style={{ gap: 8, marginBottom: "var(--space-2)" }}>
        <Icon name="clock" size={16} />
        <h2 id="recent-links-title" style={{ margin: 0 }}>Shared trips you opened</h2>
      </div>
      <p className="xs muted" style={{ marginTop: 0 }}>Remembered on this device only. Removing one doesn&apos;t affect the trip.</p>
      <ul className="recent-links">
        {shown.map((l) => (
          <li key={l.token} className="recent-link">
            <Icon name="link" size={16} className="muted" />
            <Link href={`/t/?token=${encodeURIComponent(l.token)}`} className="truncate">{l.name}</Link>
            <span className={`badge ${l.permission === "editable" ? "badge-primary" : ""}`}>{l.permission === "editable" ? "Editable" : "Readonly"}</span>
            <span className="xs muted recent-when">{openedOn(l.openedAt)}</span>
            <button type="button" className="icon-btn danger" aria-label={`Remove ${l.name} from this list`} title="Remove from this list" onClick={() => remove(l)}>
              <Icon name="x" size={16} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
