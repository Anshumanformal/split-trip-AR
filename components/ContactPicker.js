"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Modal, { historySettled } from "./ui/Modal";
import Icon from "./ui/Icon";
import { Avatar, EmptyState, Skeleton } from "./ui/Primitives";
import { familyLabel, headcount } from "./families";
import { listContacts } from "@/lib/contactsApi";
import { TRIP_PEOPLE_MAX, filterGroups, pickerGroups } from "@/lib/contacts";

const famLabel = (name) => familyLabel({ isFamily: true, name });

// Owner only: tick people from My people and add them to the trip in one go.
// onAdd(list of contacts) resolves when they're added; the modal then closes.
export default function ContactPicker({ people, onAdd, onClose }) {
  const [contacts, setContacts] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    listContacts().then((c) => live && setContacts(c), (e) => live && setLoadError(e.message));
    return () => { live = false; };
  }, []);

  const groups = useMemo(() => pickerGroups(contacts || [], people), [contacts, people]);
  const shown = useMemo(() => filterGroups(groups, query), [groups, query]);
  const room = Math.max(0, TRIP_PEOPLE_MAX - people.length);
  const available = groups.flatMap((g) => g.items).filter((i) => !i.inTrip);
  const over = picked.size > room;

  const toggle = (ids, on) => {
    setError("");
    setPicked((s) => {
      const next = new Set(s);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });
  };

  async function submit(ev) {
    ev.preventDefault();
    if (!picked.size || over) return;
    setBusy(true);
    setError("");
    try {
      await onAdd(contacts.filter((c) => picked.has(c.id)));
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const close = () => !busy && onClose();
  const router = useRouter();
  // Close first, then navigate once the modal's history entry is gone (see historySettled).
  const openMyPeople = () => { onClose(); historySettled().then(() => router.push("/people/")); };
  return (
    <Modal title="Add from My people" icon="users" onClose={close}
      description="Tick the people on this trip. Their family and UPI ID come along.">
      {loadError ? (
        <div className="alert alert-error" role="alert"><Icon name="alert" /><div className="alert-body">{loadError}</div></div>
      ) : contacts === null ? (
        <div className="stack" aria-busy="true">{[0, 1, 2].map((i) => <Skeleton key={i} height={40} />)}</div>
      ) : contacts.length === 0 ? (
        <EmptyState icon="users" title="My people is empty" actions={<button type="button" className="btn btn-secondary" onClick={openMyPeople}>Open My people</button>}>
          Everyone you add to your trips is saved there automatically, or you can add people yourself.
        </EmptyState>
      ) : (
        <form onSubmit={submit} className="stack" noValidate>
          <div className="row wrap" style={{ gap: "var(--space-2)" }}>
            <div className="input-group search grow" style={{ minWidth: 200 }}>
              <Icon name="search" size={16} />
              <input type="search" placeholder="Search name, family or UPI ID…" aria-label="Search My people" value={query} onChange={(e) => setQuery(e.target.value)} data-autofocus />
            </div>
            {available.length > 0 && (
              <button
                type="button" className="btn btn-ghost btn-sm"
                onClick={() => {
                  const ids = filterGroups(groups, query).flatMap((g) => g.items).filter((i) => !i.inTrip).map((i) => i.contact.id);
                  toggle(ids, !ids.every((id) => picked.has(id)));
                }}
              >
                {query.trim() ? "Select / clear matches" : "Select / clear all"}
              </button>
            )}
          </div>

          {shown.length === 0 ? (
            <p className="muted small" style={{ padding: "var(--space-4) 0", textAlign: "center" }}>No one matches “{query.trim()}”.</p>
          ) : (
            <div className="picker-list" role="group" aria-label="My people">
              {shown.map((g) => {
                const free = g.items.filter((i) => !i.inTrip).map((i) => i.contact.id);
                const all = free.length > 0 && free.every((id) => picked.has(id));
                const some = free.some((id) => picked.has(id));
                return (
                  <div key={g.key || "none"} className="picker-group" role="group" aria-label={g.family ? famLabel(g.family) : "No family"}>
                    <div className="picker-group-head">
                      {g.family ? (
                        <label className="picker-row picker-family">
                          <input
                            type="checkbox" checked={all} disabled={!free.length}
                            ref={(el) => el && (el.indeterminate = some && !all)}
                            onChange={(e) => toggle(free, e.target.checked)}
                            aria-label={`Select everyone in ${famLabel(g.family)}`}
                          />
                          <Icon name="users" size={14} />
                          <span className="strong truncate">{famLabel(g.family)}</span>
                          <span className="xs muted">{headcount(g.items.length)}</span>
                        </label>
                      ) : (
                        <span className="eyebrow">No family</span>
                      )}
                    </div>
                    {g.items.map(({ contact: c, inTrip }) => (
                      <label key={c.id} className={`picker-row ${g.family ? "in-family" : ""} ${inTrip ? "is-disabled" : ""}`}>
                        <input type="checkbox" disabled={inTrip} checked={inTrip || picked.has(c.id)} onChange={(e) => toggle([c.id], e.target.checked)} />
                        <Avatar name={c.name} />
                        <span className="grow" style={{ minWidth: 0 }}>
                          <span className="truncate" style={{ display: "block" }}>{c.name}</span>
                          {c.upiId && <span className="xs muted truncate" style={{ display: "block" }}>{c.upiId}</span>}
                        </span>
                        {inTrip && <span className="badge">On this trip</span>}
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
          )}

          {(error || over) && (
            <div className="alert alert-error" role="alert"><Icon name="alert" /><div className="alert-body">
              {error || `A trip can have up to ${TRIP_PEOPLE_MAX} people. You can add ${room} more; ${picked.size} are selected.`}
            </div></div>
          )}
          <div className="picker-foot">
            <span className="small muted" aria-live="polite">
              {picked.size ? `${picked.size} selected` : available.length ? "Nobody selected yet" : "Everyone in My people is already on this trip."}
            </span>
            <span className="grow" />
            <button type="button" className="link-btn small" onClick={openMyPeople} disabled={busy}>Manage My people</button>
            <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || !picked.size || over}>
              {busy && <span className="spinner" />} {picked.size ? `Add ${headcount(picked.size)}` : "Add"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
