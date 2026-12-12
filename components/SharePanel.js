"use client";

import { useState } from "react";
import { shareUrl } from "@/lib/supabase";

export default function SharePanel({ trip, onUpdate }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const url = shareUrl(trip.share_token);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Copy this link:", url);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function update(patch) {
    setBusy(true);
    try {
      await onUpdate(patch);
    } finally {
      setBusy(false);
    }
  }

  function resetLink() {
    if (!confirm("Create a new link? The current link will stop working for everyone.")) return;
    update({ share_token: crypto.randomUUID().replaceAll("-", "") });
  }

  const message = `Add your expenses for "${trip.name}" here: ${url}`;

  return (
    <div className="card share">
      <div className="row between">
        <div>
          <h2>Share link</h2>
          <p className="muted small">Anyone with this link can add people and expenses, no sign-in needed.</p>
        </div>
        <label className="switch">
          <input type="checkbox" checked={trip.link_enabled} disabled={busy} onChange={(e) => update({ link_enabled: e.target.checked })} />
          <span className="switch-track" />
          <span>{trip.link_enabled ? "Link on" : "Link off"}</span>
        </label>
      </div>
      {trip.link_enabled ? (
        <>
          <div className="row">
            <input className="grow mono" readOnly value={url} onFocus={(e) => e.target.select()} />
            <button className="btn btn-primary" onClick={copy}>{copied ? "Copied!" : "Copy"}</button>
          </div>
          <div className="row">
            <a className="btn btn-secondary btn-sm" target="_blank" rel="noreferrer"
              href={`https://wa.me/?text=${encodeURIComponent(message)}`}>Share on WhatsApp</a>
            <button className="btn btn-ghost btn-sm" onClick={resetLink} disabled={busy}>Reset link</button>
          </div>
        </>
      ) : (
        <p className="alert">The link is off. Nobody can open it until you turn it back on.</p>
      )}
    </div>
  );
}
