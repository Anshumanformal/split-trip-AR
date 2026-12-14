"use client";

import { useState } from "react";
import { shareUrl } from "@/lib/supabase";

const LABEL = { editable: "Editable", readonly: "Readonly" };

function LinkRow({ trip, link, busy, onPermission, onRevoke }) {
  const [copied, setCopied] = useState(false);
  const url = shareUrl(link.token);
  const message = link.permission === "editable"
    ? `Add your expenses for "${trip.name}" here: ${url}`
    : `See the expenses for "${trip.name}" here: ${url}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Copy this link:", url);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <li className="share-link">
      <div className="row between wrap">
        <span className={`badge ${link.permission === "editable" ? "badge-pos" : ""}`}>
          {link.permission === "editable" ? "✏️ Editable" : "👁 Readonly"}
        </span>
        <div className="row">
          <select
            aria-label="Link permission" value={link.permission} disabled={busy}
            onChange={(e) => onPermission(link, e.target.value)}
          >
            <option value="readonly">Readonly</option>
            <option value="editable">Editable</option>
          </select>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onRevoke(link)}>Revoke</button>
        </div>
      </div>
      <div className="row">
        <input className="grow mono" readOnly value={url} aria-label={`${LABEL[link.permission]} link`} onFocus={(e) => e.target.select()} />
        <button className="btn btn-primary" onClick={copy}>{copied ? "Copied!" : "Copy"}</button>
        <a className="btn btn-secondary btn-sm" target="_blank" rel="noreferrer" title="Share on WhatsApp"
          href={`https://wa.me/?text=${encodeURIComponent(message)}`}>WhatsApp</a>
      </div>
    </li>
  );
}

export default function SharePanel({ trip, links, api, onChange, onError }) {
  const [permission, setPermission] = useState("readonly"); // safest default
  const [busy, setBusy] = useState(false);

  async function run(fn) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const create = () => run(async () => onChange([...links, await api.createLink(permission)]));

  const changePermission = (link, next) => {
    if (next === link.permission) return;
    if (next === "editable" && !confirm("Allow everyone with this link to add and edit expenses?")) return;
    run(async () => {
      const updated = await api.setLinkPermission(link.id, next);
      onChange(links.map((l) => (l.id === link.id ? updated : l)));
    });
  };

  const revoke = (link) => {
    if (!confirm(`Revoke this ${LABEL[link.permission]} link? It will stop working for everyone who has it.`)) return;
    run(async () => {
      await api.revokeLink(link.id);
      onChange(links.filter((l) => l.id !== link.id));
    });
  };

  return (
    <div className="card share">
      <div>
        <h2>Share links</h2>
        <p className="muted small">
          No sign-in needed. <strong>Readonly</strong> links can only view; <strong>Editable</strong> links can also add
          people and add or edit expenses.
        </p>
      </div>
      {trip.is_locked && (
        <p className="alert">The trip is locked, so every link is view-only until you unlock it.</p>
      )}
      {links.length ? (
        <ul className="share-links">
          {links.map((l) => (
            <LinkRow key={l.id} trip={trip} link={l} busy={busy} onPermission={changePermission} onRevoke={revoke} />
          ))}
        </ul>
      ) : (
        <p className="muted small">No active links. Create one to share this trip.</p>
      )}
      <div className="row wrap">
        <label className="muted small" htmlFor="new-link-permission">New link access</label>
        <select id="new-link-permission" value={permission} onChange={(e) => setPermission(e.target.value)} disabled={busy}>
          <option value="readonly">Readonly</option>
          <option value="editable">Editable</option>
        </select>
        <button className="btn btn-secondary btn-sm" onClick={create} disabled={busy}>+ Create link</button>
      </div>
    </div>
  );
}
