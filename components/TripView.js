"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import ExpenseForm from "./ExpenseForm";
import TransferForm from "./TransferForm";
import People from "./People";
import Summary from "./Summary";
import ExpenseList, { CategoryFilter } from "./ExpenseList";
import CategoryBreakdown from "./CategoryBreakdown";
import SharePanel from "./SharePanel";
import ActivityLog from "./ActivityLog";
import AttachmentsModal, { useFileCache } from "./Attachments";
import DefaultSplitModal, { describeDefaultSplit } from "./DefaultSplit";
import { TripReportButton } from "./ReportButtons";
import { BarChart, HBarList, spendingSeries } from "./Charts";
import Icon from "./ui/Icon";
import Menu from "./ui/Menu";
import Modal from "./ui/Modal";
import { useConfirm } from "./ui/Confirm";
import { useToast } from "./ui/Toast";
import { Alert, EmptyState, Skeleton, StatCard, TripStatus, PermissionBadge } from "./ui/Primitives";
import { money as formatMoney, todayISO, prettyDate } from "@/lib/format";
import { CurrencyProvider } from "@/lib/useMoney";
import CurrencySelect from "./CurrencySelect";
import { buildTripExport, tripFileName } from "@/lib/tripFile";
import { buildTripCsv, csvFileName } from "@/lib/csv";
import { restoreTrip, trashTrip } from "@/lib/trashApi";
import { matchesCategory } from "@/lib/categories";
import { computeFamilyTotals, computeTotals, isPayment, normFamily, settleUp, spendingOnly } from "@/lib/calc";
import { familyIndex, familyLabel, headcount } from "./families";

// Settle-up is per family: suggested payments between family keys (see lib/calc).

// Load errors meaning this page can no longer be used to make changes (share link revoked, trip deleted).
const ACCESS_LOST = /invalid or has been revoked|has been revoked|link is invalid|trip not found/i;
// Share-link rate limits: temporary, so shown as a normal error, never as "access lost".
const RATE_LIMITED = /too many (changes|requests) (from|for) this link/i;

function dateRange(expenses) {
  if (!expenses.length) return null;
  const d = expenses.map((e) => e.date).sort();
  return d[0] === d[d.length - 1] ? prettyDate(d[0]) : `${prettyDate(d[0])} – ${prettyDate(d[d.length - 1])}`;
}

function DateFilter({ value, onChange }) {
  const today = todayISO();
  return (
    <div className="segmented small" role="group" aria-label="Filter by date">
      <button type="button" aria-pressed={value === null} className={value === null ? "active" : ""} onClick={() => onChange(null)}>All time</button>
      <button type="button" aria-pressed={value === today} className={value === today ? "active" : ""} onClick={() => onChange(today)}>Today</button>
      <input
        type="date" className="input-sm" aria-label="Pick a date" value={value || ""} onChange={(e) => onChange(e.target.value || null)}
        style={{ width: "auto", minHeight: 28, border: "none", boxShadow: "none", background: "transparent", fontSize: "var(--text-sm)" }}
      />
    </div>
  );
}

function TripSkeleton() {
  return (
    <div className="stack-lg" aria-busy="true" aria-label="Loading trip">
      <Skeleton height={34} width="40%" />
      <Skeleton height={16} width="60%" />
      <div className="stat-grid">{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={104} />)}</div>
      <Skeleton height={280} />
    </div>
  );
}

function DetailsModal({ name, description, currency, canChangeCurrency, onSave, onClose }) {
  const [value, setValue] = useState(name);
  const [desc, setDesc] = useState(description || "");
  const [cur, setCur] = useState(currency);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(ev) {
    ev.preventDefault();
    const n = value.trim();
    const d = desc.trim();
    if (!n) return setError("Enter a trip name.");
    if (n === name && d === (description || "") && cur === currency) return onClose();
    setBusy(true);
    try {
      await onSave({ name: n.slice(0, 60), description: d.slice(0, 500), currency: cur });
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal size="sm" title="Edit trip details" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <label className="field">
          <span>Trip name</span>
          <input data-autofocus maxLength={60} value={value} aria-invalid={Boolean(error)} onChange={(e) => { setValue(e.target.value); setError(""); }} />
          {error && <span className="field-error"><Icon name="alert" size={12} />{error}</span>}
        </label>
        <label className="field">
          <span>Description <span className="muted">(optional)</span></span>
          <textarea rows={3} maxLength={500} placeholder="Where, when, anything worth remembering" value={desc} onChange={(e) => setDesc(e.target.value)} />
          <span className="field-hint">{desc.trim().length}/500</span>
        </label>
        <label className="field">
          <span>Currency</span>
          <CurrencySelect value={cur} onChange={setCur} disabled={!canChangeCurrency} />
          <span className="field-hint">{canChangeCurrency ? "Balances and settling up are in this currency." : "The currency can only be changed before any expenses are added."}</span>
        </label>
        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function TripView({ api, onDeleted, initialNotice = null, onLoaded }) {
  const toast = useToast();
  const router = useRouter();
  const confirm = useConfirm();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [accessLost, setAccessLost] = useState(""); // set when a reload shows the link/trip is gone
  const [refreshing, setRefreshing] = useState(false);
  const [filterDate, setFilterDate] = useState(null); // null = all time
  const [catFilter, setCatFilter] = useState("");
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("overview");
  const [editing, setEditing] = useState(null); // expense being edited
  const [adding, setAdding] = useState(false);
  const [addKind, setAddKind] = useState("expense"); // Add dialog: "expense" or "transfer" (money given)
  const [renaming, setRenaming] = useState(false);
  const [splitting, setSplitting] = useState(false); // default split dialog
  const [exporting, setExporting] = useState(false);
  const [filesFor, setFilesFor] = useState(null); // expense id whose receipts are open
  const fileUrl = useFileCache(api);
  const formDirty = useRef(false); // unsaved changes in the open add/edit form
  const latest = useRef(null); // latest data, for undo callbacks that run after re-renders
  latest.current = data;
  const trackDirty = useCallback((d) => { formDirty.current = d; }, []);

  // Closing or reloading the tab with an unsaved expense asks the browser to confirm.
  useEffect(() => {
    const onUnload = (ev) => { if (formDirty.current) { ev.preventDefault(); ev.returnValue = ""; } };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  // Loads can overlap (tab focus, Refresh, Export, Report, reload after a failed save) and finish
  // out of order. Only the newest load is applied, and only if no local write finished after it started
  // (its response could predate that write). writeVersion is bumped around every successful write.
  const loadSeq = useRef(0);
  const writeVersion = useRef(0);
  const fetchLatest = useCallback(async () => {
    const seq = ++loadSeq.current;
    const startedAt = writeVersion.current;
    setRefreshing(true);
    try {
      const fresh = await api.load();
      if (seq === loadSeq.current && startedAt === writeVersion.current) {
        setData(fresh);
        setLoadError("");
        setAccessLost("");
      }
      return fresh;
    } catch (e) {
      if (seq === loadSeq.current) {
        // A rate-limited reload keeps the loaded data as is: just say so (the first load still shows the error page).
        if (RATE_LIMITED.test(e.message) && latest.current) toast(e.message, "error");
        else {
          setLoadError(e.message);
          if (ACCESS_LOST.test(e.message)) setAccessLost(e.message);
        }
      }
      throw e;
    } finally {
      if (seq === loadSeq.current) setRefreshing(false);
    }
  }, [api, toast]);
  const load = useCallback(() => fetchLatest().catch(() => null), [fetchLatest]);

  useEffect(() => {
    load();
  }, [load]);

  // Pick up changes made elsewhere (e.g. the admin locking the trip) when the tab is shown again.
  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  useEffect(() => {
    if (initialNotice) toast(initialNotice, "ok");
  }, [initialNotice, toast]);

  useEffect(() => {
    if (data?.trip?.name) onLoaded?.(data.trip.name, data.permission, data.trip.id);
  }, [data?.trip?.name, onLoaded]);

  // UI permissions mirror what the server enforces: the trip lock always wins over link permissions.
  const isOwner = api.canManage;
  const locked = Boolean(data?.trip?.is_locked);
  const readonlyLink = !isOwner && (data?.permission !== "editable" || Boolean(accessLost));
  const canEdit = Boolean(data) && !locked && !readonlyLink && !accessLost; // add/edit people and expenses
  const formOpen = adding || Boolean(editing);

  // Edit access can disappear while the add/edit form is open (trip locked, link made readonly or revoked,
  // noticed on a reload): close the form for real, so it doesn't warn on leave or pop back up later.
  useEffect(() => {
    if (!data || canEdit || !formOpen) return;
    const lostChanges = formDirty.current;
    setAdding(false);
    setEditing(null);
    formDirty.current = false;
    const why = locked ? "The trip was locked" : accessLost ? "This link no longer works" : "You no longer have edit access";
    toast(`${why}, so the expense form was closed${lostChanges ? ". Your changes weren't saved." : "."}`, "error");
  }, [canEdit, formOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(
    () => (data ? (filterDate ? data.expenses.filter((e) => e.date === filterDate) : data.expenses) : []),
    [data, filterDate],
  );

  if (loadError && !data) {
    return (
      <div className="card narrow">
        <EmptyState icon="alert" title="Can't open this trip">{loadError}</EmptyState>
      </div>
    );
  }
  if (!data) return <TripSkeleton />;

  const { trip, people, expenses } = data;
  const currency = trip.currency || "INR";
  const money = (n) => formatMoney(n, currency);
  const patch = (p) => setData((d) => ({ ...d, ...p }));
  const canDelete = isOwner && !locked && !accessLost;
  const files = data.files || [];
  const fileCounts = {};
  files.forEach((f) => { fileCounts[f.expenseId] = (fileCounts[f.expenseId] || 0) + 1; });
  const filesExpense = filesFor && expenses.find((e) => e.id === filesFor);
  const defaultSplitInfo = describeDefaultSplit(trip.default_split, people);
  const setFiles = (fn) => setData((d) => ({ ...d, files: fn(d.files || []) }));

  // Spending figures exclude recorded paybacks; balances and settle-up include them.
  const spend = spendingOnly(expenses);
  const spendFiltered = spendingOnly(filtered);
  const allTotal = spend.reduce((s, e) => s + e.amount, 0);
  const total = spendFiltered.reduce((s, e) => s + e.amount, 0);
  const fam = familyIndex(people);
  const su = settleUp(people, expenses);
  const settlements = [...su.families, ...su.within];
  const outstanding = settlements.reduce((s, x) => s + x.amt, 0) / 100;
  const range = dateRange(spend);
  const autoLocked = locked && su.settled && expenses.some(isPayment);

  // A rejected write usually means the page is stale (e.g. the trip was just locked): reload it.
  // Any load that started before a write finished is dropped (see fetchLatest).
  const write = async (fn) => {
    writeVersion.current++;
    try {
      const result = await fn();
      writeVersion.current++;
      return result;
    } catch (e) {
      load();
      throw e;
    }
  };
  const toastErrors = (fn) => fn().catch((e) => toast(e.message, "error"));
  // Success toast with an Undo button. Undo runs at most once; if it's rejected (e.g. the trip
  // was locked or changed meanwhile) the error is shown and the page reloads.
  const undoable = (text, undo) => toast(text, "ok", { action: { label: "Undo", onClick: () => toastErrors(() => write(undo)) } });
  const setExpenses = (fn) => setData((d) => ({ ...d, expenses: fn(d.expenses) }));
  const setPeople = (fn) => setData((d) => ({ ...d, people: fn(d.people) }));
  // Payments are between families; a recorded payment's people stand for their families.
  const personName = (id) => latest.current?.people.find((p) => p.id === id)?.name || "someone";
  // Payments between families name the families; between members of one family, the people.
  const partyNames = (from, to) => {
    const ppl = latest.current?.people ?? [];
    const fi = familyIndex(ppl);
    const known = (id) => ppl.some((p) => p.id === id);
    const same = known(from) && fi.groupOf(from) === fi.groupOf(to);
    const n = (id) => (!known(id) ? "someone" : same ? personName(id) : fi.labelOf(id));
    return [n(from), n(to)];
  };

  const closeForms = () => { setAdding(false); setAddKind("expense"); setEditing(null); formDirty.current = false; };
  // Switching between Expense and Money given clears the form: ask first if it has unsaved changes.
  const switchAddKind = async (k) => {
    if (k === addKind) return;
    if (formDirty.current && !(await confirm({
      title: "Discard changes?", icon: "alert", tone: "warning", confirmLabel: "Discard", cancelLabel: "Keep editing",
      message: "Switching clears what you've typed so far.",
    }))) return;
    formDirty.current = false;
    setAddKind(k);
  };

  // An Undo that locks the trip closes the add/edit form: ask first if it has unsaved changes.
  const okToCloseForm = async () => !formDirty.current || confirm({
    title: "Discard changes?", icon: "alert", tone: "warning", confirmLabel: "Discard and undo", cancelLabel: "Keep editing",
    message: "Undoing this locks the trip, which closes the expense form. Your unsaved changes in it will be lost.",
  });
  // Would recording this payment settle everyone (so the server locks the trip)?
  const wouldSettle = (from, to, amt) => {
    const d = latest.current;
    const pay = { paidBy: from, splitAmong: [to], amount: amt / 100, shares: null, kind: "settlement" };
    return settleUp(d.people, [...d.expenses, pay]).settled;
  };

  // Admin only. The server records the payment and, once everyone is settled, locks the trip (one transaction).
  // relock: undoing an Unmark that reopened a manually locked trip locks it again.
  async function markPaid(s, { relock = false } = {}) {
    const res = await api.markPaid(s.from, s.to, s.amt / 100);
    setData((d) => ({ ...d, trip: { ...d.trip, ...res.trip }, expenses: [...d.expenses, res.expense] }));
    let trip = res.trip;
    if (trip.is_locked) closeForms();
    else if (relock) {
      closeForms();
      trip = await api.setLocked(true);
      setData((d) => ({ ...d, trip }));
    }
    const text = res.trip.is_locked
      ? "All balances are settled. The trip is now locked."
      : relock
        ? `Marked ${partyNames(s.from, s.to).join(" → ")} (${money(s.amt / 100)}) as paid. The trip is locked again.`
        : `Marked ${partyNames(s.from, s.to).join(" → ")} (${money(s.amt / 100)}) as paid.`;
    undoable(text, () => unmarkPaid(res.expense));
  }
  // Admin only. Removes a recorded payment; a locked trip is reopened since it's no longer settled.
  async function unmarkPaid(e) {
    const res = await api.unmarkPaid(e.id);
    setData((d) => ({ ...d, trip: { ...d.trip, ...res.trip }, expenses: d.expenses.filter((x) => x.id !== e.id) }));
    const [pf, pt] = partyNames(e.paidBy, e.splitAmong[0]);
    const text = `Payment from ${pf} to ${pt} unmarked${res.reopened ? ". The trip is open again." : "."}`;
    const s = { from: e.paidBy, to: e.splitAmong[0], amt: Math.round(e.amount * 100) };
    undoable(text, async () => {
      if ((res.reopened || wouldSettle(s.from, s.to, s.amt)) && !(await okToCloseForm())) return toast("Undo cancelled.");
      return markPaid(s, { relock: Boolean(res.reopened) });
    });
  }

  const actions = {
    addPerson: (name, family) => write(async () => {
      const p = await api.addPerson(name, normFamily(family) || null);
      setPeople((ps) => [...ps, p]);
      if (!isOwner) return toast(`${p.name} added.`);
      undoable(`${p.name} added.`, async () => {
        // Only undo while nobody has used them yet. Others may have since added expenses with this
        // person, so check the latest saved data (the server refuses too, as a last line of defence).
        const fresh = await fetchLatest();
        if (fresh.expenses.some((e) => e.paidBy === p.id || e.splitAmong.includes(p.id))) {
          throw new Error(`${p.name} is now part of some expenses, so they can't be removed automatically.`);
        }
        if (!fresh.people.some((x) => x.id === p.id)) return toast(`${p.name} was already removed.`);
        await api.removePerson(p.id);
        setPeople((ps) => ps.filter((x) => x.id !== p.id));
        toast(`${p.name} removed.`);
      });
    }),
    // Owner only: several people picked from My people, added all at once with a single Undo.
    addPeople: (list) => write(async () => {
      let added;
      try {
        added = await api.addPeople(list.map((c) => ({ name: c.name, family: normFamily(c.family) || null, upiId: c.upiId })));
      } catch (e) {
        throw /duplicate key|people_trip_name_uniq/i.test(e.message)
          ? new Error("Someone you picked was just added to this trip by someone else. The list has been refreshed; try again.") : e;
      }
      setPeople((ps) => [...ps, ...added]);
      const label = added.length === 1 ? added[0].name : `${added.length} people`;
      undoable(`${label} added.`, async () => {
        const fresh = await fetchLatest();
        const used = added.filter((p) => fresh.expenses.some((e) => e.paidBy === p.id || e.splitAmong.includes(p.id)));
        if (used.length) {
          throw new Error(`${used.map((p) => p.name).join(", ")} ${used.length === 1 ? "is" : "are"} now part of some expenses, so they can't be removed automatically.`);
        }
        const ids = new Set(added.filter((p) => fresh.people.some((x) => x.id === p.id)).map((p) => p.id));
        if (ids.size) await api.removePeople([...ids]);
        setPeople((ps) => ps.filter((x) => !ids.has(x.id)));
        toast(`${label} removed.`);
      });
    }),
    removePerson: (id) => write(async () => {
      const p = people.find((x) => x.id === id);
      await api.removePerson(id);
      setPeople((ps) => ps.filter((x) => x.id !== id));
      undoable(`${p.name} removed.`, async () => {
        const back = await api.restorePerson(p);
        setPeople((ps) => [...ps, back]);
        toast(`${p.name} restored.`);
      });
    }),
    // Owner only (open trip). Moves a person into a family, or out of it (family = null).
    setFamily: (id, family) => write(async () => {
      const p = people.find((x) => x.id === id);
      const prev = normFamily(p.family) || null;
      const next = normFamily(family) || null;
      if ((prev ?? "") === (next ?? "")) return;
      const apply = async (value) => {
        const res = await api.setFamily(id, value);
        const saved = res && typeof res === "object" && "family" in res ? res.family : value;
        setPeople((ps) => ps.map((x) => (x.id === id ? { ...x, family: saved } : x)));
      };
      await apply(next);
      const where = (value) => (value ? familyLabel({ name: value, isFamily: true }) : "no family");
      undoable(next ? `${p.name} moved to ${where(next)}.` : `${p.name} removed from ${where(prev)}.`, async () => {
        await apply(prev);
        toast(`${p.name} is back in ${where(prev)}.`);
      });
    }),
    // Saves (or, for the owner, changes or clears with null) a person's UPI ID. Editable links can only
    // add a missing one, so there's nothing for them to undo.
    setUpi: (id, upi) => write(async () => {
      const p = people.find((x) => x.id === id);
      const prev = p.upiId ?? null;
      const apply = async (value) => {
        const res = await api.setUpi(id, value);
        setPeople((ps) => ps.map((x) => (x.id === id ? { ...x, upiId: res.upiId } : x)));
        return res.upiId;
      };
      const next = await apply(upi);
      if (next === prev) return;
      const text = next ? `Saved ${p.name}'s UPI ID.` : `Removed ${p.name}'s UPI ID.`;
      if (!isOwner) return toast(text);
      undoable(text, async () => {
        await apply(prev);
        toast(prev ? `${p.name}'s UPI ID is back to ${prev}.` : `${p.name}'s UPI ID removed.`);
      });
    }),
    addExpense: (e) => write(async () => {
      const created = await api.addExpense(e);
      setExpenses((xs) => [...xs, created]);
      closeForms();
      // Only the owner can delete, so link users fix a mistake by editing instead.
      if (!isOwner) return toast("Expense added. Made a mistake? You can edit it from the list.");
      undoable(`Added “${created.description}”.`, async () => {
        await api.removeExpense(created.id);
        setExpenses((xs) => xs.filter((x) => x.id !== created.id));
        toast("Expense removed.");
      });
    }),
    updateExpense: (id, e) => write(async () => {
      const before = expenses.find((x) => x.id === id);
      const updated = await api.updateExpense(id, e); // errors are shown inside the edit form
      setExpenses((xs) => xs.map((x) => (x.id === id ? updated : x)));
      closeForms();
      undoable(`Updated “${updated.description}”.`, async () => {
        const restored = await api.updateExpense(id, before);
        setExpenses((xs) => xs.map((x) => (x.id === id ? restored : x)));
        toast("Changes undone.");
      });
    }),
    // Money given. The server locks the trip if this settles everyone.
    addTransfer: (t) => write(async () => {
      const res = await api.addTransfer(t);
      setData((d) => ({ ...d, trip: { ...d.trip, ...res.trip }, expenses: [...d.expenses, res.expense] }));
      closeForms();
      const x = res.expense;
      const what = `${personName(x.paidBy)} gave ${personName(x.splitAmong[0])} ${money(x.amount)}`;
      const text = res.trip.is_locked ? `Recorded: ${what}. All balances are settled, so the trip is now locked.` : `Recorded: ${what}.`;
      if (!isOwner) return toast(`${text}${res.trip.is_locked ? "" : " Made a mistake? You can edit it from the list."}`);
      undoable(text, async () => {
        if (res.trip.is_locked) {
          const trip = await api.setLocked(false);
          setData((d) => ({ ...d, trip }));
        }
        await api.removeExpense(x.id);
        setExpenses((xs) => xs.filter((e) => e.id !== x.id));
        toast(res.trip.is_locked ? "Removed. The trip is open again." : "Removed.");
      });
    }),
    removeExpense: (id) => toastErrors(() => write(async () => {
      const e = expenses.find((x) => x.id === id);
      if (e.kind === "settlement") return unmarkPaid(e);
      await api.removeExpense(id);
      setExpenses((xs) => xs.filter((x) => x.id !== id));
      undoable(`Deleted “${e.description}”.`, async () => {
        const back = await api.restoreExpense(e);
        setExpenses((xs) => [...xs, back]);
        toast(`Restored “${e.description}”.`);
      });
    })),
    // Errors go to the attachments dialog, which shows them.
    addFile: (expenseId, file) => write(async () => {
      const f = await api.addFile(expenseId, file);
      setFiles((fs) => [...fs, f]);
    }),
    removeFile: (f) => write(async () => {
      await api.removeFile(f.id);
      setFiles((fs) => fs.filter((x) => x.id !== f.id));
      undoable(`Removed “${f.name}”.`, async () => {
        const back = await api.restoreFile(f.id);
        setFiles((fs) => (fs.some((x) => x.id === back.id) ? fs : [...fs, back]));
        toast(`Restored “${back.name}”.`);
      });
    }),
    markPaid: (s) => toastErrors(() => write(() => markPaid(s))),
    unmarkPaid: (e) => toastErrors(() => write(() => unmarkPaid(e))),
    editDetails: ({ name, description, currency }) => write(async () => {
      const prev = { name: trip.name, description: trip.description || null, currency: trip.currency || "INR" };
      const next = {};
      if (name !== prev.name) next.name = name;
      if ((description || null) !== prev.description) next.description = description || null;
      if (currency && currency !== prev.currency) next.currency = currency;
      patch({ trip: await api.updateTrip(next) });
      undoable(next.name || next.currency ? "Trip details saved." : "Description saved.", async () => {
        patch({ trip: await api.updateTrip(prev) });
        toast("Trip details changed back.");
      });
    }),
    setDefaultSplit: (next) => write(async () => {
      const prev = trip.default_split ?? null;
      patch({ trip: await api.updateTrip({ default_split: next }) });
      undoable(next ? "Default split saved." : "New expenses will be split equally.", async () => {
        patch({ trip: await api.updateTrip({ default_split: prev }) });
        toast("Default split changed back.");
      });
    }),
  };

  // Closing the add/edit form by mistake (Esc, backdrop, Back) asks before throwing away typed data.
  async function closeFormSafely() {
    if (formDirty.current && !(await confirm({
      title: "Discard changes?", icon: "alert", tone: "warning", confirmLabel: "Discard", cancelLabel: "Keep editing",
      message: "You have unsaved changes in this expense.",
    }))) return;
    closeForms();
  }

  async function setLocked(next) {
    if (next) closeForms();
    writeVersion.current++;
    patch({ trip: await api.setLocked(next) });
    writeVersion.current++;
  }

  async function toggleLock() {
    const ok = locked
      ? await confirm({
        title: `Unlock “${trip.name}”?`, icon: "unlock", confirmLabel: "Unlock trip",
        message: "Expenses can be added and changed again, according to each share link's permission.",
      })
      : await confirm({
        title: `Lock “${trip.name}”?`, icon: "lock", tone: "warning", confirmLabel: "Lock trip",
        message: "The trip becomes read-only for everyone, including you and Editable links: no expenses or people can be added, edited or deleted.\n\nViewing and export keep working. You can unlock it later." +
          (settlements.length ? `\n\nNote: balances aren't settled yet (${money(outstanding)} outstanding).` : ""),
      });
    if (!ok) return;
    const next = !locked;
    try {
      await setLocked(next);
      undoable(next ? "Trip locked." : "Trip unlocked.", async () => {
        if (!next && !(await okToCloseForm())) return toast("Undo cancelled.");
        await setLocked(!next);
        toast(next ? "Trip unlocked again." : "Trip locked again.");
      });
    } catch (e) {
      toast(e.message, "error");
      load();
    }
  }

  // format: "json" (a trip file that can be imported) or "csv" (for spreadsheets).
  async function exportTrip(format = "json") {
    setExporting(true);
    try {
      // Export the latest saved data, including anything added via the link since the page loaded.
      const fresh = await fetchLatest();
      const csv = format === "csv";
      const blob = csv
        ? new Blob([buildTripCsv(fresh)], { type: "text/csv;charset=utf-8" })
        : new Blob([JSON.stringify(buildTripExport(fresh), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = csv ? csvFileName(fresh.trip.name) : tripFileName(fresh.trip.name);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast(csv ? "Spreadsheet downloaded." : "Trip exported.");
    } catch (e) {
      toast(`Export failed: ${e.message}`, "error");
    } finally {
      setExporting(false);
    }
  }

  // Report uses the latest saved data, like export does.
  async function reportData() {
    const fresh = await fetchLatest();
    return { id: fresh.trip.id, name: fresh.trip.name, description: fresh.trip.description || "", currency: fresh.trip.currency || "INR", isLocked: Boolean(fresh.trip.is_locked), people: fresh.people, expenses: fresh.expenses };
  }

  // Moves the trip to the trash (recoverable for 30 days from My Trips), so a plain confirm is enough.
  async function remove() {
    const ok = await confirm({
      title: `Move “${trip.name}” to trash?`, tone: "danger", icon: "trash", confirmLabel: "Move to trash",
      message: `The trip, with its ${people.length} people and ${expenses.length} expenses, disappears from your trips and its share links stop working.\n\nYou can restore it for 30 days from Recently deleted on My Trips. After that it's deleted permanently.`,
    });
    if (!ok) return;
    const { id, name: tripName } = trip;
    try {
      await trashTrip(id);
    } catch (e) {
      toast(e.message, "error");
      load();
      return;
    }
    closeForms();
    toast(`“${tripName}” moved to trash. You can restore it for 30 days.`, "ok", {
      action: {
        label: "Undo",
        // This page is gone by now: restore, then reopen the trip.
        onClick: () => restoreTrip(id)
          .then(() => { toast(`Restored “${tripName}”.`); router.push(`/trip/?id=${id}`); })
          .catch((e) => toast(e.message, "error")),
      },
    });
    onDeleted?.();
  }

  const tabs = [
    { id: "overview", label: "Dashboard", icon: "pieChart" },
    { id: "expenses", label: "Expenses", icon: "receipt", count: expenses.length },
    { id: "people", label: "Participants", icon: "users", count: people.length },
    ...(isOwner ? [
      { id: "sharing", label: "Sharing", icon: "share", count: data.links.length },
      { id: "activity", label: "Activity", icon: "activity" },
      { id: "settings", label: "Settings", icon: "settings" },
    ] : []),
  ];
  const activeTab = tabs.some((t) => t.id === tab) ? tab : "overview";

  const q = query.trim().toLowerCase();
  const name = (id) => people.find((p) => p.id === id)?.name ?? "";
  const famName = (id) => (fam.groupOf(id)?.isFamily ? fam.labelOf(id) : "");
  const byCat = catFilter ? filtered.filter((e) => matchesCategory(e, catFilter)) : filtered;
  const visible = q ? byCat.filter((e) => e.description.toLowerCase().includes(q) || e.notes?.toLowerCase().includes(q) || name(e.paidBy).toLowerCase().includes(q) || famName(e.paidBy).toLowerCase().includes(q)) : byCat;

  const familyPaid = computeFamilyTotals(people, computeTotals(people, spend));
  const series = spendingSeries(spend, 10);

  const onTabKey = (ev) => {
    const i = tabs.findIndex((t) => t.id === activeTab);
    const next = ev.key === "ArrowRight" ? i + 1 : ev.key === "ArrowLeft" ? i - 1 : null;
    if (next === null) return;
    const t = tabs[(next + tabs.length) % tabs.length];
    setTab(t.id);
    document.getElementById(`tab-${t.id}`)?.focus();
  };

  return (
    <CurrencyProvider value={currency}>
    <div className="trip-layout">
      <div className="trip-hero">
        <div style={{ minWidth: 0 }}>
          <h1>
            <span>{trip.name}</span>
            <TripStatus locked={locked} />
            {!isOwner && <PermissionBadge permission={readonlyLink ? "readonly" : "editable"} />}
          </h1>
          <div className="trip-meta">
            <span><Icon name="calendar" size={14} /> {range || "No expenses yet"}</span>
            <span><Icon name="users" size={14} /> {headcount(people.length)}{fam.hasFamilies ? ` · ${fam.groups.length} ${fam.groups.length === 1 ? "family" : "families"}` : ""}</span>
            <span><Icon name="receipt" size={14} /> {spend.length} expense{spend.length === 1 ? "" : "s"}</span>
            <span><Icon name="wallet" size={14} /> {money(allTotal)} total</span>
          </div>
          {trip.description && <p className="trip-desc">{trip.description}</p>}
        </div>
        <div className="page-actions">
          <button className="btn btn-secondary btn-icon" onClick={load} disabled={refreshing} aria-label="Refresh" title="Refresh">
            {refreshing ? <span className="spinner" /> : <Icon name="refresh" size={16} />}
          </button>
          {spend.length > 0 && <TripReportButton getTrip={reportData} label="Report (PDF)" />}
          <Menu label="Export" trigger={(p) => (
            <button {...p} className="btn btn-secondary" disabled={exporting}>
              {exporting ? <span className="spinner" /> : <Icon name="download" size={16} />} {exporting ? "Exporting…" : "Export"}
            </button>
          )}>
            {(close) => (
              <>
                <button role="menuitem" className="menu-item" onClick={() => { close(); exportTrip("json"); }}><Icon name="download" /> Trip file (to import later)</button>
                <button role="menuitem" className="menu-item" onClick={() => { close(); exportTrip("csv"); }}><Icon name="download" /> Spreadsheet (CSV)</button>
              </>
            )}
          </Menu>
          {isOwner && (
            <Menu label="Trip actions" trigger={(p) => (
              <button {...p} className="btn btn-secondary btn-icon" aria-label="Trip actions" title="Trip actions"><Icon name="more" /></button>
            )}>
              {(close) => (
                <>
                  {!locked && <button role="menuitem" className="menu-item" onClick={() => { close(); setRenaming(true); }}><Icon name="edit" /> Edit trip details</button>}
                  <button role="menuitem" className="menu-item" onClick={() => { close(); toggleLock(); }}>
                    <Icon name={locked ? "unlock" : "lock"} /> {locked ? "Unlock trip" : "Lock trip"}
                  </button>
                  <button role="menuitem" className="menu-item" onClick={() => { close(); setTab("sharing"); }}><Icon name="share" /> Manage share links</button>
                  <button role="menuitem" className="menu-item" onClick={() => { close(); setTab("activity"); }}><Icon name="activity" /> View activity</button>
                  {!accessLost && (
                    <>
                      <div className="menu-sep" />
                      <button role="menuitem" className="menu-item danger" onClick={() => { close(); remove(); }}><Icon name="trash" /> Move to trash</button>
                    </>
                  )}
                </>
              )}
            </Menu>
          )}
          {canEdit && people.length > 0 && (
            <button className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} /> Add expense</button>
          )}
        </div>
      </div>

      {locked && (
        <div className="alert alert-locked" role="status">
          <Icon name="lock" />
          <div className="alert-body">
            {isOwner ? (
              <><strong>{autoLocked ? "All settled. This trip was locked automatically." : "This trip is locked."}</strong> Nobody, including you, can add, edit or delete anything until you unlock it. Viewing and export still work.
                {autoLocked && " Marked a payment as paid by mistake? Use Unmark under Settle up; the trip reopens automatically."}</>
            ) : (
              <><strong>Trip closed.</strong> This trip has been closed by the admin. You can view expenses but cannot make changes.</>
            )}
          </div>
          {isOwner && <button className="btn btn-secondary btn-sm" onClick={toggleLock}><Icon name="unlock" size={14} /> Unlock trip</button>}
        </div>
      )}
      {accessLost ? (
        <Alert kind="error" icon="alert" role="alert">
          <strong>{isOwner ? "This trip is no longer available." : "This link no longer works."}</strong> {accessLost.replace(/\.$/, "")}.
          {" "}You can still see the last loaded data, but no changes can be made.{isOwner ? " If it was moved to trash, you can restore it from Recently deleted on My Trips." : " Ask the trip owner for a new link."}
        </Alert>
      ) : loadError && (
        <Alert kind="warning" icon="alert" role="alert">
          <strong>Couldn&apos;t refresh this trip.</strong> {loadError} Showing the last loaded data.{" "}
          <button type="button" className="btn-link" onClick={load} disabled={refreshing}>Try again</button>
        </Alert>
      )}
      {!isOwner && !locked && !accessLost && (
        readonlyLink ? (
          <Alert kind="info" icon="eye" role="status"><strong>Readonly access.</strong> You have readonly access to this trip.</Alert>
        ) : (
          <Alert kind="info" icon="link">
            You&apos;re adding expenses to <strong>{trip.name}</strong> through a shared link. No sign-in needed. You can add and
            edit expenses; only the trip owner can delete entries.
          </Alert>
        )
      )}

      <div>
        <div className="tabs" role="tablist" aria-label="Trip sections" onKeyDown={onTabKey}>
          {tabs.map((t) => (
            <button
              key={t.id} id={`tab-${t.id}`} role="tab" className="tab" aria-selected={activeTab === t.id}
              aria-controls={`panel-${t.id}`} tabIndex={activeTab === t.id ? 0 : -1} onClick={() => setTab(t.id)}
            >
              <Icon name={t.icon} size={16} /> {t.label}
              {t.count !== undefined && <span className="count">{t.count}</span>}
            </button>
          ))}
        </div>

        <div role="tabpanel" id={`panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`} className="stack-lg">
          {activeTab === "overview" && (
            <>
              <div className="stat-grid">
                <StatCard label={filterDate ? `Spent on ${prettyDate(filterDate)}` : "Total spent"} value={money(total)} icon="wallet" tone="primary"
                  sub={filterDate ? `${money(allTotal)} all time` : range || "No expenses yet"} />
                <StatCard label="Expenses" value={spendFiltered.length} icon="receipt" sub={filterDate ? `${spend.length} all time` : "Recorded on this trip"} />
                <StatCard label="Per head" value={people.length ? money(allTotal / people.length) : "—"} icon="users"
                  sub={fam.hasFamilies ? `${headcount(people.length)} in ${fam.groups.length} ${fam.groups.length === 1 ? "family" : "families"}` : `${people.length} participants`} />
                <StatCard label="Outstanding" value={money(outstanding)} icon="scale" tone={outstanding ? "warning" : "success"}
                  sub={settlements.length ? `${settlements.length} payment${settlements.length === 1 ? "" : "s"} to settle` : "Everyone is settled"} />
              </div>

              <Summary
                people={people} expenses={filtered} header={<DateFilter value={filterDate} onChange={setFilterDate} />}
                onMarkPaid={isOwner && !locked && !accessLost && !filterDate ? actions.markPaid : undefined}
                onUnmarkPaid={isOwner && !accessLost ? actions.unmarkPaid : undefined}
                // UPI payments are rupees only.
                pay={filterDate || accessLost || currency !== "INR" ? undefined : {
                  tripName: trip.name, canSaveUpi: canEdit, canReplaceUpi: isOwner && canEdit, onSaveUpi: actions.setUpi,
                }}
              />

              {spend.length > 0 && (
                <div className="two-col">
                  <section className="card">
                    <div className="card-header"><div><h2>Spending over time</h2><p>Total expenses per {series.length && series[0].key.length === 7 ? "month" : "day"}.</p></div></div>
                    <BarChart data={series} label="Spending over time" />
                  </section>
                  <section className="card">
                    <div className="card-header"><div><h2>Who paid</h2><p>Amount paid by each {fam.hasFamilies ? "family" : "person"}.</p></div></div>
                    <HBarList
                      items={fam.groups.map((g) => {
                        const paid = familyPaid[g.key].paid / 100;
                        const pct = allTotal ? `${Math.round((paid / allTotal) * 100)}%` : "";
                        return { key: g.key, label: familyLabel(g), value: paid, note: g.isFamily ? [headcount(g.size), pct].filter(Boolean).join(" · ") : pct };
                      }).sort((a, b) => b.value - a.value)}
                    />
                  </section>
                </div>
              )}
              {spend.length > 0 && <CategoryBreakdown expenses={filtered} />}
            </>
          )}

          {activeTab === "expenses" && (
            <section className="card card-flush" aria-label="Expenses">
              <div className="list-head">
                <div className="input-group" style={{ flex: "1 1 220px", maxWidth: 360 }}>
                  <Icon name="search" size={16} />
                  <input type="search" placeholder={fam.hasFamilies ? "Search expenses, notes, payer or family…" : "Search expenses, notes or payer…"} aria-label="Search expenses" value={query} onChange={(e) => setQuery(e.target.value)} />
                </div>
                <DateFilter value={filterDate} onChange={setFilterDate} />
                <CategoryFilter expenses={filtered} value={catFilter} onChange={setCatFilter} />
              </div>
              {visible.length ? (
                <ExpenseList
                  people={people} expenses={visible} canEdit={canEdit} canDelete={canDelete} canUnmark={isOwner && !accessLost} showSource={isOwner}
                  tripLocked={locked}
                  onEdit={setEditing} onRemove={actions.removeExpense}
                  fileCounts={fileCounts} onFiles={(e) => setFilesFor(e.id)}
                />
              ) : (
                <EmptyState
                  icon="receipt" title={expenses.length ? "No matching expenses" : "No expenses yet"}
                  actions={!expenses.length && canEdit && people.length > 0 && <button className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} /> Add expense</button>}
                >
                  {expenses.length ? "Try a different search, date or category." : people.length ? (canEdit ? "Record the first expense of the trip." : "Nothing has been recorded yet.") : "Add participants first, then record expenses."}
                </EmptyState>
              )}
              {visible.length > 0 && (
                <div className="list-foot">
                  <span>
                    {(() => {
                      const n = spendingOnly(visible).length;
                      const p = visible.length - n;
                      return `${n} expense${n === 1 ? "" : "s"}${p ? ` · ${p} payment${p === 1 ? "" : "s"}` : ""}${filterDate ? ` on ${prettyDate(filterDate)}` : ""}`;
                    })()}
                  </span>
                  <span className="strong tabular">{money(spendingOnly(visible).reduce((s, e) => s + e.amount, 0))}</span>
                </div>
              )}
            </section>
          )}

          {activeTab === "people" && (
            <People
              people={people} expenses={expenses} canAdd={canEdit} canManage={canDelete}
              onAdd={actions.addPerson} onAddMany={isOwner ? actions.addPeople : undefined} onRemove={actions.removePerson} onSetFamily={actions.setFamily}
              canEditUpi={canEdit} onSetUpi={actions.setUpi}
            />
          )}

          {activeTab === "sharing" && isOwner && (
            <SharePanel
              trip={trip} links={data.links} api={api}
              onChange={(fn) => { writeVersion.current++; setData((d) => ({ ...d, links: fn(d.links) })); }}
            />
          )}

          {activeTab === "activity" && isOwner && <ActivityLog tripId={trip.id} refreshKey={data} />}

          {activeTab === "settings" && isOwner && (
            <>
              <section className="card">
                <div className="card-header"><div><h2>Trip settings</h2><p>Manage this trip&apos;s details and access.</p></div></div>
                <div className="settings-row">
                  <div className="settings-text"><strong>{trip.name}</strong><p className="pre-line">{trip.description || "No description."}</p></div>
                  <button className="btn btn-secondary" onClick={() => setRenaming(true)} disabled={locked}><Icon name="edit" size={16} /> Edit details</button>
                </div>
                <div className="settings-row">
                  <div className="settings-text">
                    <strong>Default split for new expenses</strong>
                    <p>{defaultSplitInfo.text} Each expense can still be split differently.</p>
                    {defaultSplitInfo.warning && <p className="text-neg"><Icon name="alert" size={12} /> {defaultSplitInfo.warning}</p>}
                  </div>
                  <button className="btn btn-secondary" onClick={() => setSplitting(true)} disabled={locked || !people.length} aria-label="Change default split"><Icon name="users" size={16} /> Change</button>
                </div>
                <div className="settings-row">
                  <div className="settings-text">
                    <strong>Trip status</strong>
                    <p>{locked
                      ? `Locked${trip.locked_at ? ` on ${new Date(trip.locked_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}. Everyone has view-only access.`
                      : "Open. People with Editable links can add and edit expenses."}</p>
                  </div>
                  <button className="btn btn-secondary" onClick={toggleLock}>
                    <Icon name={locked ? "unlock" : "lock"} size={16} /> {locked ? "Unlock trip" : "Lock trip"}
                  </button>
                </div>
                <div className="settings-row">
                  <div className="settings-text"><strong>Export</strong><p>Download every person and expense as a file you can import later, or as a spreadsheet (CSV) for Excel or Google Sheets.</p></div>
                  <div className="row" style={{ gap: "var(--space-2)", flexWrap: "wrap" }}>
                    <button className="btn btn-secondary" onClick={() => exportTrip("json")} disabled={exporting}><Icon name="download" size={16} /> Export trip</button>
                    <button className="btn btn-secondary" onClick={() => exportTrip("csv")} disabled={exporting}><Icon name="download" size={16} /> CSV</button>
                  </div>
                </div>
              </section>
              <section className="card danger-zone">
                <div className="settings-row">
                  <div className="settings-text">
                    <strong className="text-neg">Move to trash</strong>
                    <p>Hides this trip and turns off its share links. You can restore it for 30 days from Recently deleted on My Trips; after that it&apos;s deleted permanently.</p>
                  </div>
                  <button className="btn btn-danger" onClick={remove} disabled={Boolean(accessLost)}><Icon name="trash" size={16} /> Move to trash</button>
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      {adding && canEdit && (
        <Modal
          title={addKind === "transfer" ? "Record money given" : "Add expense"}
          description={addKind === "transfer" ? `Money one person gave another in ${trip.name}.` : `Record a payment for ${trip.name}.`}
          onClose={closeFormSafely}
        >
          <div className="segmented" role="group" aria-label="What to add" style={{ marginBottom: "var(--space-4)" }}>
            <button type="button" aria-pressed={addKind === "expense"} className={addKind === "expense" ? "active" : ""} onClick={() => switchAddKind("expense")}>
              <Icon name="receipt" size={14} /> Expense
            </button>
            <button type="button" aria-pressed={addKind === "transfer"} className={addKind === "transfer" ? "active" : ""} onClick={() => switchAddKind("transfer")}>
              <Icon name="send" size={14} /> Money given
            </button>
          </div>
          {addKind === "transfer"
            ? <TransferForm people={people} onSubmit={actions.addTransfer} onCancel={closeFormSafely} onDirtyChange={trackDirty} />
            : <ExpenseForm people={people} defaultSplit={trip.default_split} onSubmit={actions.addExpense} onCancel={closeFormSafely} onDirtyChange={trackDirty} />}
        </Modal>
      )}
      {filesExpense && (
        <AttachmentsModal
          expense={filesExpense} files={files.filter((f) => f.expenseId === filesExpense.id)}
          canAdd={canEdit} getUrl={fileUrl} onClose={() => setFilesFor(null)}
          onAdd={(file) => actions.addFile(filesExpense.id, file)} onRemove={canDelete ? actions.removeFile : null}
        />
      )}
      {editing && canEdit && (
        <Modal title={editing.kind === "transfer" ? "Edit money given" : "Edit expense"} onClose={closeFormSafely}>
          {editing.kind === "transfer" ? (
            <TransferForm
              key={editing.id} people={people} initial={editing} onCancel={closeFormSafely} onDirtyChange={trackDirty}
              onSubmit={(t) => actions.updateExpense(editing.id, {
                description: t.description || "Money given", amount: t.amount, paidBy: t.from, date: t.date,
                splitAmong: [t.to], shares: null, category: null, notes: t.notes,
              })}
            />
          ) : (
            <ExpenseForm
              key={editing.id} people={people} initial={editing}
              onSubmit={(e) => actions.updateExpense(editing.id, e)} onCancel={closeFormSafely} onDirtyChange={trackDirty}
            />
          )}
        </Modal>
      )}
      {splitting && !locked && isOwner && <DefaultSplitModal people={people} split={trip.default_split} onSave={actions.setDefaultSplit} onClose={() => setSplitting(false)} />}
      {renaming && !locked && <DetailsModal name={trip.name} description={trip.description} currency={currency} canChangeCurrency={!expenses.length} onSave={actions.editDetails} onClose={() => setRenaming(false)} />}
    </div>
    </CurrencyProvider>
  );
}
