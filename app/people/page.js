"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { useBreadcrumbs } from "@/components/AppShell";
import FamilyPicker, { resolveFamily } from "@/components/FamilyPicker";
import { familyLabel, familyNames, headcount } from "@/components/families";
import Icon from "@/components/ui/Icon";
import Modal from "@/components/ui/Modal";
import { useConfirm } from "@/components/ui/Confirm";
import { useToast } from "@/components/ui/Toast";
import { Alert, Avatar, EmptyState, Skeleton } from "@/components/ui/Primitives";
import { CONTACTS_MAX, filterGroups, nameKey, pickerGroups } from "@/lib/contacts";
import { addContact, contactError, listContacts, removeContact, restoreContact, updateContact } from "@/lib/contactsApi";
import { normUpi, upiError } from "@/lib/upi";

const famLabel = (name) => familyLabel({ isFamily: true, name });

// Shared checks for the add form and the edit dialog. Returns { errors, values }.
function validate({ name, family, upi }, contacts, names, selfId) {
  const errors = {};
  const n = name.trim().replace(/\s+/g, " ");
  if (!n) errors.name = "Enter a name.";
  else if (n.length > 40) errors.name = "Use at most 40 characters.";
  else if (contacts.some((c) => c.id !== selfId && nameKey(c.name) === nameKey(n))) errors.name = `"${n}" is already in My people.`;
  const f = resolveFamily(family, names);
  if (f.error) errors.family = f.error;
  const u = normUpi(upi);
  if (u && upiError(u)) errors.upi = upiError(u);
  return { errors, values: { name: n, family: f.family ?? null, upiId: u || null } };
}

function Fields({ value, setValue, errors, setErrors, names, autoFocus }) {
  const set = (k, v) => { setValue({ ...value, [k]: v }); setErrors({ ...errors, [k]: null, form: null }); };
  const err = (k) => errors[k] && <span className="field-error" role="alert"><Icon name="alert" size={12} />{errors[k]}</span>;
  return (
    <>
      <label className="field">
        <span>Name</span>
        <input data-autofocus={autoFocus || undefined} maxLength={40} placeholder="e.g. Asha" value={value.name} aria-invalid={Boolean(errors.name)} onChange={(e) => set("name", e.target.value)} />
        {err("name")}
      </label>
      <div className="field">
        <span>Family <span className="muted">(optional)</span></span>
        <FamilyPicker aria-label="Family (optional)" placeholder="Select or create" names={names} value={value.family} onChange={(v) => set("family", v)} />
        {err("family")}
      </div>
      <label className="field">
        <span>UPI ID <span className="muted">(optional)</span></span>
        <input type="text" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={100} placeholder="name@okaxis" value={value.upi} aria-invalid={Boolean(errors.upi)} onChange={(e) => set("upi", e.target.value)} />
        {err("upi")}
      </label>
    </>
  );
}

const blank = { name: "", family: { text: "", createNew: false }, upi: "" };

function EditDialog({ contact, contacts, names, onSave, onClose }) {
  const [value, setValue] = useState({ name: contact.name, family: { text: contact.family ?? "", createNew: false }, upi: contact.upiId ?? "" });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  async function submit(ev) {
    ev.preventDefault();
    const { errors: errs, values } = validate(value, contacts, names, contact.id);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await onSave(contact, values);
      onClose();
    } catch (e) {
      setErrors({ form: contactError(e, values.name) });
      setBusy(false);
    }
  }
  return (
    <Modal title={`Edit ${contact.name}`} icon="edit" onClose={() => !busy && onClose()}
      description="Used when you add them to a trip from now on. People already on a trip aren't changed.">
      <form onSubmit={submit} noValidate className="stack">
        <Fields value={value} setValue={setValue} errors={errors} setErrors={setErrors} names={names} autoFocus />
        {errors.form && <Alert kind="error" role="alert">{errors.form}</Alert>}
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy && <span className="spinner" />} Save</button>
        </div>
      </form>
    </Modal>
  );
}

export default function MyPeople() {
  const { session } = useRequireAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const [contacts, setContacts] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [value, setValue] = useState(blank);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const formRef = useRef(null);
  useBreadcrumbs([{ label: "My people" }]);

  useEffect(() => {
    if (!session) return;
    listContacts().then(setContacts, (e) => setLoadError(e.message));
  }, [session]);

  const list = useMemo(() => contacts || [], [contacts]);
  const names = useMemo(() => familyNames(list), [list]);
  const groups = useMemo(() => filterGroups(pickerGroups(list, []), query), [list, query]);

  if (!session) return <div className="loading">Loading…</div>;

  const put = (c) => setContacts((xs) => [...(xs || []).filter((x) => x.id !== c.id), c]);

  async function add(ev) {
    ev.preventDefault();
    const { errors: errs, values } = validate(value, list, names);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const c = await addContact(values);
      put(c);
      // The family is kept, so the next member of the same family is quick to add.
      setValue({ ...blank, family: { text: values.family ?? "", createNew: false } });
      toast(`${c.name} added to My people.`, "ok", { action: { label: "Undo", onClick: () => remove(c, { undo: true }) } });
      formRef.current?.querySelector("input")?.focus();
    } catch (e) {
      setErrors({ form: contactError(e, values.name) });
    } finally {
      setBusy(false);
    }
  }

  async function save(before, values) {
    const c = await updateContact(before.id, values);
    put(c);
    toast(`${c.name} updated.`, "ok", {
      action: {
        label: "Undo",
        onClick: () => updateContact(before.id, before)
          .then((b) => { put(b); toast("Changes undone."); })
          .catch((e) => toast(contactError(e, before.name), "error")),
      },
    });
  }

  // undo: removing a person that was just added (Undo of Add), so no confirmation and no further Undo.
  async function remove(c, { undo = false } = {}) {
    if (!undo) {
      const ok = await confirm({
        title: `Remove ${c.name} from My people?`, tone: "danger", icon: "user", confirmLabel: "Remove",
        message: "They stay on any trips they're already part of. You just won't see them when picking people for a trip.",
      });
      if (!ok) return;
    }
    try {
      await removeContact(c.id);
      setContacts((xs) => xs.filter((x) => x.id !== c.id));
      toast(`${c.name} removed from My people.`, "ok", undo ? undefined : {
        action: {
          label: "Undo",
          onClick: () => restoreContact(c)
            .then((b) => { put(b); toast(`${c.name} is back.`); })
            .catch((e) => toast(contactError(e, c.name), "error")),
        },
      });
    } catch (e) {
      toast(e.message, "error");
    }
  }

  const full = list.length >= CONTACTS_MAX;
  return (
    <>
      <div className="page-header">
        <div>
          <h1>My people</h1>
          <p className="subtitle">
            Everyone you travel with, in one list for all your trips. In a trip, use <strong>Add from My people</strong> to tick and add them in one go.
            People you add to your trips are saved here automatically. Only you can see this list.
          </p>
        </div>
      </div>

      {loadError && <div style={{ marginBottom: "var(--space-4)" }}><Alert kind="error" role="alert">{loadError}</Alert></div>}

      <section className="card" style={{ marginBottom: "var(--space-5)" }}>
        <div className="card-header"><div><h2>Add a person</h2><p>Family and UPI ID are optional. They come along when you add this person to a trip.</p></div></div>
        <form ref={formRef} onSubmit={add} noValidate className="stack">
          <div className="contact-add">
            <Fields value={value} setValue={setValue} errors={errors} setErrors={setErrors} names={names} />
            <div className="field">
              <span className="contact-add-spacer" aria-hidden="true">&nbsp;</span>
              <button className="btn btn-primary" disabled={busy || full || contacts === null || !value.name.trim()}>
                {busy ? <span className="spinner" /> : <Icon name="userPlus" size={16} />} Add
              </button>
            </div>
          </div>
          {full && <Alert kind="warning">My people can hold up to {CONTACTS_MAX} people. Remove some to add more.</Alert>}
          {errors.form && <Alert kind="error" role="alert">{errors.form}</Alert>}
        </form>
      </section>

      <section className="card card-flush">
        <div className="list-head">
          <div>
            <h2>People</h2>
            <p className="muted small">{contacts === null ? "Loading…" : `${headcount(list.length)}${names.length ? ` · ${names.length} ${names.length === 1 ? "family" : "families"}` : ""}`}</p>
          </div>
          {list.length > 0 && (
            <div className="input-group search" style={{ flex: "0 1 280px" }}>
              <Icon name="search" size={16} />
              <input type="search" placeholder="Search name, family or UPI ID…" aria-label="Search My people" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          )}
        </div>
        {contacts === null ? (
          <div className="stack" style={{ padding: "var(--space-5)" }} aria-busy="true">{[0, 1, 2].map((i) => <Skeleton key={i} height={40} />)}</div>
        ) : list.length === 0 ? (
          <EmptyState icon="users" title="No one here yet">
            Add the people you travel with. Anyone you add to your trips will also show up here.
          </EmptyState>
        ) : groups.length === 0 ? (
          <EmptyState icon="search" title="No one matches" actions={<button className="btn btn-secondary" onClick={() => setQuery("")}>Clear search</button>}>
            Try a different name, family or UPI ID.
          </EmptyState>
        ) : (
          <ul className="people-list">
            {groups.map((g) => (
              <li key={g.key || "none"} className="family-group">
                <div className="family-head">
                  <span className="avatar lg" aria-hidden="true"><Icon name={g.family ? "users" : "user"} size={16} /></span>
                  <div className="grow strong truncate">{g.family ? famLabel(g.family) : "No family"} <span className="muted small">· {headcount(g.items.length)}</span></div>
                </div>
                <ul className="contact-list" aria-label={g.family ? `${famLabel(g.family)} members` : "People without a family"}>
                  {g.items.map(({ contact: c }) => (
                    <li key={c.id} className="contact-row">
                      <Avatar name={c.name} />
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className="truncate">{c.name}</div>
                        {c.upiId && <div className="xs muted truncate"><Icon name="wallet" size={11} /> {c.upiId}</div>}
                      </div>
                      <button className="icon-btn" title={`Edit ${c.name}`} aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}><Icon name="edit" size={16} /></button>
                      <button className="icon-btn danger" title={`Remove ${c.name}`} aria-label={`Remove ${c.name}`} onClick={() => remove(c)}><Icon name="trash" size={16} /></button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing && <EditDialog contact={editing} contacts={list} names={names} onSave={save} onClose={() => setEditing(null)} />}
    </>
  );
}
