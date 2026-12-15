"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "./ui/Icon";
import { useConfirm } from "./ui/Confirm";
import { useToast } from "./ui/Toast";
import { Alert } from "./ui/Primitives";
import { listTrashed, purgeTrip, restoreTrip } from "@/lib/trashApi";

const DAY = 24 * 60 * 60 * 1000;

function timeLeft(purgeAt) {
  const days = Math.ceil((new Date(purgeAt).getTime() - Date.now()) / DAY);
  if (days <= 0) return "Deleted permanently today";
  return `${days} day${days === 1 ? "" : "s"} left`;
}
const deletedOn = (iso) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

// "Recently deleted" on My Trips: trips in the trash can be restored for 30 days.
// Renders nothing when the trash is empty. refreshKey: change it to re-fetch (e.g. after the trips list reloads).
export default function TrashList({ refreshKey, onRestored }) {
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const panelId = useId();
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(null); // id of the trip being restored/deleted

  const load = useCallback(async () => {
    try {
      setItems(await listTrashed());
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  if (error && !items?.length) {
    return (
      <div className="trash-section">
        <Alert kind="warning" role="alert">
          <strong>Couldn&apos;t load recently deleted trips.</strong> {error}{" "}
          <button type="button" className="btn-link" onClick={load}>Try again</button>
        </Alert>
      </div>
    );
  }
  if (!items?.length) return null;

  async function restore(t) {
    setBusy(t.id);
    try {
      await restoreTrip(t.id);
      setItems((xs) => xs.filter((x) => x.id !== t.id));
      onRestored?.(t);
      toast(`Restored “${t.name}”.`, "ok", { action: { label: "Open", onClick: () => router.push(`/trip/?id=${t.id}`) } });
    } catch (e) {
      toast(e.message, "error");
      load();
    } finally {
      setBusy(null);
    }
  }

  async function purge(t) {
    const ok = await confirm({
      title: `Delete “${t.name}” forever?`, tone: "danger", icon: "trash", confirmLabel: "Delete forever",
      message: `This permanently deletes the trip with its ${t.people_count} people, ${t.expense_count} expenses, share links and history. This cannot be undone.`,
      requireText: t.name,
    });
    if (!ok) return;
    setBusy(t.id);
    try {
      await purgeTrip(t.id);
      setItems((xs) => xs.filter((x) => x.id !== t.id));
      toast(`“${t.name}” was deleted permanently.`);
    } catch (e) {
      toast(e.message, "error");
      load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card card-flush trash-section" aria-label="Recently deleted">
      <button type="button" className="trash-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        <Icon name={open ? "chevronDown" : "chevronRight"} size={16} />
        <Icon name="trash" size={16} />
        <span className="grow"><strong>Recently deleted</strong> <span className="muted">· {items.length} trip{items.length === 1 ? "" : "s"}</span></span>
        <span className="xs muted trash-hint">Restorable for 30 days</span>
      </button>
      {open && (
        <ul id={panelId} className="trash-list">
          {items.map((t) => (
            <li key={t.id} className="trash-item">
              <div className="trash-text">
                <div className="strong truncate">{t.name}</div>
                <div className="xs muted">
                  Deleted {deletedOn(t.deleted_at)} · {t.people_count} {t.people_count === 1 ? "person" : "people"} · {t.expense_count} expense{t.expense_count === 1 ? "" : "s"}
                </div>
              </div>
              <span className="badge badge-warning">{timeLeft(t.purge_at)}</span>
              <div className="row">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => restore(t)} disabled={busy === t.id} aria-label={`Restore ${t.name}`}>
                  <Icon name="refresh" size={14} /> {busy === t.id ? "Working…" : "Restore"}
                </button>
                <button type="button" className="btn btn-danger btn-sm" onClick={() => purge(t)} disabled={busy === t.id} aria-label={`Delete ${t.name} forever`}>
                  <Icon name="trash" size={14} /> Delete forever
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
