"use client";

import { useEffect, useRef, useState } from "react";
import { shareUrl } from "@/lib/supabase";
import Icon from "./ui/Icon";
import Modal from "./ui/Modal";
import QrCode, { downloadQrPng } from "./QrCode";
import { useConfirm } from "./ui/Confirm";
import { useToast } from "./ui/Toast";
import { Alert, EmptyState, PermissionBadge } from "./ui/Primitives";
import { dateOf } from "@/lib/format";

const LABEL = { editable: "Editable", readonly: "Readonly" };

// Large QR of a share link, for someone sitting nearby to scan, with a PNG download for printing or sending.
function LinkQr({ trip, link, url, onClose }) {
  const toast = useToast();
  const kind = link.permission === "editable" ? "Scan to add expenses" : "Scan to see the expenses";
  async function download() {
    try {
      const slug = trip.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip";
      await downloadQrPng(url, `splittripar-${slug}-${link.permission}-qr.png`, [trip.name, kind]);
    } catch (e) {
      toast(`Couldn't create the image: ${e.message}`, "error");
    }
  }
  return (
    <Modal title={`${LABEL[link.permission]} link QR code`} icon="qr" onClose={onClose} description={`Anyone who scans it can ${link.permission === "editable" ? "see and add expenses to" : "see"} “${trip.name}”, just like with the link.`}>
      <div className="upi-qr-wrap">
        <QrCode text={url} label={`QR code of the ${LABEL[link.permission].toLowerCase()} link`} className="upi-qr link-qr" />
        <span className="xs muted" style={{ wordBreak: "break-all" }}>{url}</span>
      </div>
      <div className="modal-foot">
        <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
        <button type="button" className="btn btn-primary" onClick={download}><Icon name="download" size={16} /> Download PNG</button>
      </div>
    </Modal>
  );
}

function LinkRow({ trip, link, busy, onPermission, onRevoke }) {
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [canShare, setCanShare] = useState(false); // device share sheet, checked after mount
  useEffect(() => { setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function"); }, []);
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

  async function share() {
    try {
      await navigator.share({ title: trip.name, text: message });
    } catch (e) {
      if (e?.name !== "AbortError") window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener");
    }
  }

  return (
    <li className="share-link" data-permission={link.permission}>
      <div className="share-link-head">
        <div className="row wrap">
          <PermissionBadge permission={link.permission} />
          {trip.is_locked && link.permission === "editable" && <span className="badge"><Icon name="lock" size={11} /> view-only while locked</span>}
          <span className="xs muted">Created {dateOf(link.created_at)}</span>
        </div>
        <div className="row">
          <select
            className="select-sm" aria-label="Link permission" value={link.permission} disabled={busy}
            onChange={(e) => onPermission(link, e.target.value)} style={{ width: "auto" }}
          >
            <option value="readonly">Readonly</option>
            <option value="editable">Editable</option>
          </select>
          <button className="btn btn-danger-outline btn-sm" disabled={busy} onClick={() => onRevoke(link)}>Revoke</button>
        </div>
      </div>
      <div className="share-link-url">
        <input className="grow" readOnly value={url} aria-label={`${LABEL[link.permission]} link`} onFocus={(e) => e.target.select()} />
        <button className="btn btn-primary" onClick={copy} aria-live="polite">
          <Icon name={copied ? "check" : "copy"} size={16} /> {copied ? "Copied!" : "Copy"}
        </button>
        {canShare ? (
          <button className="btn btn-secondary" onClick={share} title="Share with an app"><Icon name="message" size={16} /> Share</button>
        ) : (
          <a className="btn btn-secondary" target="_blank" rel="noreferrer" title="Share on WhatsApp"
            href={`https://wa.me/?text=${encodeURIComponent(message)}`}><Icon name="message" size={16} /> WhatsApp</a>
        )}
        <button className="btn btn-secondary" onClick={() => setShowQr(true)} title="Show QR code"><Icon name="qr" size={16} /> QR</button>
      </div>
      {showQr && <LinkQr trip={trip} link={link} url={url} onClose={() => setShowQr(false)} />}
    </li>
  );
}

export default function SharePanel({ trip, links, api, onChange }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [permission, setPermission] = useState("readonly"); // safest default
  const [busy, setBusy] = useState(false);
  // Undo callbacks outlive the render that created them, so they read busy state and links from refs.
  const busyRef = useRef(false);

  // links can change between an action and its Undo (which may even run after this panel unmounted),
  // so changes are applied as updaters on the latest list: onChange((links) => newLinks).
  const update = (fn) => onChange(fn);

  // undo: optional { run, done } shown as an Undo button on the success toast.
  async function run(fn, ok, undo, isUndo = false) {
    if (busyRef.current) {
      if (isUndo) toast("Another change is still being saved. Try again in a moment.", "error");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await fn();
      const u = typeof undo === "function" ? undo(result) : undo;
      if (ok) toast(ok, "ok", u ? { action: { label: "Undo", onClick: () => run(u.run, u.done, null, true) } } : {});
    } catch (e) {
      toast(e.message, "error");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const create = () => run(async () => {
    const link = await api.createLink(permission);
    update((ls) => [...ls, link]);
    return link;
  }, `${LABEL[permission]} link created.`, (link) => ({
    done: "Link removed.",
    run: async () => {
      await api.revokeLink(link.id);
      update((ls) => ls.filter((l) => l.id !== link.id));
    },
  }));

  const changePermission = async (link, next) => {
    if (next === link.permission) return;
    if (next === "editable") {
      const ok = await confirm({
        title: "Make this link editable?", icon: "edit", tone: "warning", confirmLabel: "Make editable",
        message: "Everyone who has this link will be able to add people and add or edit expenses.",
      });
      if (!ok) return;
    }
    const set = (perm) => async () => {
      const updated = await api.setLinkPermission(link.id, perm);
      update((ls) => ls.map((l) => (l.id === link.id ? updated : l)));
    };
    run(set(next), `Link is now ${LABEL[next]}.`, { run: set(link.permission), done: `Link is ${LABEL[link.permission]} again.` });
  };

  const revoke = async (link) => {
    const ok = await confirm({
      title: `Revoke this ${LABEL[link.permission]} link?`, tone: "danger", icon: "link", confirmLabel: "Revoke link",
      message: "It will stop working immediately for everyone who has it. You can undo this for a few minutes; after that, create a new link instead.",
    });
    if (!ok) return;
    run(async () => {
      await api.revokeLink(link.id);
      update((ls) => ls.filter((l) => l.id !== link.id));
    }, "Link revoked.", {
      done: "Link restored. It works again.",
      run: async () => {
        const back = await api.restoreLink(link.id);
        update((ls) => [...ls.filter((l) => l.id !== back.id), back].sort((a, b) => a.created_at.localeCompare(b.created_at)));
      },
    });
  };

  return (
    <div className="stack-lg">
      <section className="card" aria-labelledby="new-link-title">
        <div className="card-header">
          <div>
            <h2 id="new-link-title">Create a share link</h2>
            <p>Friends open the link in a browser. No sign-in needed.</p>
          </div>
        </div>
        <fieldset className="perm-options" style={{ border: 0, padding: 0, margin: 0 }} disabled={busy}>
          <legend className="sr-only">New link access</legend>
          <label className="perm-option">
            <input type="radio" name="new-link-permission" value="readonly" checked={permission === "readonly"} onChange={() => setPermission("readonly")} />
            <div>
              <strong><Icon name="eye" size={16} /> Readonly <span className="badge">Default</span></strong>
              <span>Can view expenses, balances and settle-up. Can&apos;t change anything.</span>
            </div>
          </label>
          <label className="perm-option">
            <input type="radio" name="new-link-permission" value="editable" checked={permission === "editable"} onChange={() => setPermission("editable")} />
            <div>
              <strong><Icon name="edit" size={16} /> Editable</strong>
              <span>Can also add people and add or edit expenses. Only you can delete.</span>
            </div>
          </label>
        </fieldset>
        <div className="row end" style={{ marginTop: "var(--space-4)" }}>
          <button className="btn btn-primary" onClick={create} disabled={busy}><Icon name="plus" size={16} /> Create {LABEL[permission].toLowerCase()} link</button>
        </div>
      </section>

      <section className="card" aria-labelledby="links-title">
        <div className="card-header">
          <div>
            <h2 id="links-title">Active links</h2>
            <p>Change a link&apos;s access or revoke it at any time.</p>
          </div>
          <span className="badge">{links.length} active</span>
        </div>
        {trip.is_locked && (
          <div style={{ marginBottom: "var(--space-4)" }}>
            <Alert kind="warning" icon="lock">The trip is locked, so every link is view-only until you unlock it.</Alert>
          </div>
        )}
        {links.length ? (
          <ul className="share-links">
            {links.map((l) => (
              <LinkRow key={l.id} trip={trip} link={l} busy={busy} onPermission={changePermission} onRevoke={revoke} />
            ))}
          </ul>
        ) : (
          <EmptyState icon="link" title="No active links">Create one above to share this trip.</EmptyState>
        )}
      </section>
    </div>
  );
}
