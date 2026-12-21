"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "./ui/Icon";
import { Alert, EmptyState, Skeleton } from "./ui/Primitives";
import { familyLabel } from "./families";
import { loadActivity } from "@/lib/activityApi";
import { prettyDate } from "@/lib/format";
import { useMoney } from "@/lib/useMoney";

// Local copy of the category labels, so this view doesn't depend on lib/categories.
const CATEGORY = {
  food: "Food & drinks", stay: "Stay", transport: "Transport & fuel", activities: "Activities & tickets",
  shopping: "Shopping", groceries: "Groceries", other: "Other",
};
const categoryName = (c) => (c ? CATEGORY[c] || c.charAt(0).toUpperCase() + c.slice(1) : "Uncategorised");
const permissionName = (p) => (p === "editable" ? "Editable" : p === "readonly" ? "Readonly" : p || "unknown");

const FIELD = { description: "Description", amount: "Amount", paid_by: "Paid by", expense_date: "Date", split: "Split", category: "Category", notes: "Notes", original: "Paid in" };
const FIELD_ORDER = Object.keys(FIELD);

function fieldValue(field, v, money) {
  if (field === "category") return categoryName(v);
  if (v === null || v === undefined || v === "") return "—";
  if (field === "amount") return money(v);
  if (field === "expense_date" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return prettyDate(v);
  return String(v);
}

const Q = ({ children }) => <strong className="strong">“{children}”</strong>;
const B = ({ children }) => <strong className="strong">{children}</strong>;
const fam = (name) => familyLabel({ name, isFamily: true });

function who(row) {
  if (row.actor === "owner") return "You";
  if (row.actor === "link") return row.link_permission === "editable" ? "Someone with an editable link" : "Someone with a share link";
  return "Automatically";
}

// { icon, text } for one activity row. Unknown actions still render something readable.
function describe(row, money) {
  const d = row.details || {};
  const w = who(row);
  switch (row.action) {
    case "expense.added":
      return { icon: "receipt", text: <>{w} added <Q>{d.description}</Q> ({money(d.amount)}{d.paid_by_name ? <>, paid by {d.paid_by_name}</> : null}{d.category ? `, ${categoryName(d.category)}` : ""}).</> };
    case "expense.deleted":
      return { icon: "trash", text: <>{w} deleted <Q>{d.description}</Q> ({money(d.amount)}{d.paid_by_name ? <>, paid by {d.paid_by_name}</> : null}).</> };
    case "expense.edited":
      return { icon: "edit", text: <>{w} edited <Q>{d.description}</Q>.</> };
    case "payment.marked":
      return { icon: "checkCircle", text: <>{w} marked <B>{d.from_name}</B> → <B>{d.to_name}</B> ({money(d.amount)}) as paid.</> };
    case "payment.unmarked":
      return { icon: "x", text: <>{w} unmarked the payment from <B>{d.from_name}</B> to <B>{d.to_name}</B> ({money(d.amount)}).</> };
    case "transfer.added":
      return { icon: "send", text: <>{w} recorded <B>{d.from_name}</B> → <B>{d.to_name}</B> ({money(d.amount)}){d.description && d.description !== "Money given" ? <>: <Q>{d.description}</Q></> : null}.</> };
    case "transfer.edited":
      return { icon: "edit", text: <>{w} edited money given <B>{d.from_name}</B> → <B>{d.to_name}</B>{d.old_amount != null && Number(d.old_amount) !== Number(d.amount) ? <> ({money(d.old_amount)} → {money(d.amount)})</> : <> ({money(d.amount)})</>}.</> };
    case "transfer.deleted":
      return { icon: "trash", text: <>{w} deleted money given <B>{d.from_name}</B> → <B>{d.to_name}</B> ({money(d.amount)}).</> };
    case "person.added":
      return { icon: "userPlus", text: <>{w} added <B>{d.name}</B>{d.family ? <> to the <B>{fam(d.family)}</B></> : null}.</> };
    case "person.removed":
      return { icon: "user", text: <>{w} removed <B>{d.name}</B>{d.family ? <> ({fam(d.family)})</> : null}.</> };
    case "person.family_changed":
      return {
        icon: "users",
        text: d.to
          ? <>{w} moved <B>{d.name}</B> {d.from ? <>from the {fam(d.from)} </> : null}to the <B>{fam(d.to)}</B>.</>
          : <>{w} took <B>{d.name}</B> out of the {fam(d.from)}.</>,
      };
    case "person.upi_changed":
      return {
        icon: "wallet",
        text: d.to
          ? <>{w} {d.from ? "changed" : "added"} <B>{d.name}</B>&apos;s UPI ID{d.from ? <> from {d.from}</> : null} to <B>{d.to}</B>.</>
          : <>{w} removed <B>{d.name}</B>&apos;s UPI ID ({d.from}).</>,
      };
    case "trip.renamed":
      return { icon: "edit", text: <>{w} renamed the trip from <Q>{d.from}</Q> to <Q>{d.to}</Q>.</> };
    case "trip.default_split_changed": {
      const name = (m) => (m === "shares" ? "shares" : m === "percent" ? "percentages" : "equal");
      return {
        icon: "users",
        text: d.from === d.to
          ? <>{w} updated the default {name(d.to) === "percentages" ? "percentages" : "shares"} for new expenses.</>
          : <>{w} changed the default split for new expenses from <B>{name(d.from)}</B> to <B>{name(d.to)}</B>.</>,
      };
    }
    case "trip.currency_changed":
      return { icon: "globe", text: <>{w} changed the trip currency from <B>{d.from}</B> to <B>{d.to}</B>.</> };
    case "trip.description_changed":
      return {
        icon: "edit",
        text: d.to
          ? <>{w} {d.from ? "changed" : "added"} the trip description: <Q>{d.to}</Q>.</>
          : <>{w} removed the trip description.</>,
      };
    case "trip.locked":
      return d.auto
        ? { icon: "lock", text: <>The trip was locked automatically because everyone is settled.</> }
        : { icon: "lock", text: <>{w} locked the trip.</> };
    case "trip.unlocked":
      return d.auto
        ? { icon: "unlock", text: <>The trip reopened automatically because a payment was unmarked.</> }
        : { icon: "unlock", text: <>{w} unlocked the trip.</> };
    case "trip.trashed":
      return { icon: "trash", text: <>{w} moved the trip to trash.</> };
    case "trip.restored":
      return { icon: "refresh", text: <>{w} restored the trip from trash.</> };
    case "trip.imported":
      return { icon: "upload", text: <>{w} imported the trip with {d.people ?? 0} {d.people === 1 ? "person" : "people"} and {d.expenses ?? 0} {d.expenses === 1 ? "expense" : "expenses"}.</> };
    case "file.added":
      return { icon: "paperclip", text: <>{w} attached <B>{d.name}</B> to <Q>{d.description}</Q>.</> };
    case "file.removed":
      return { icon: "trash", text: <>{w} removed <B>{d.name}</B> from <Q>{d.description ?? "a deleted expense"}</Q>.</> };
    case "file.restored":
      return { icon: "paperclip", text: <>{w} restored <B>{d.name}</B> on <Q>{d.description ?? "a deleted expense"}</Q>.</> };
    case "link.created":
      return { icon: "link", text: <>{w} created a{d.permission === "editable" ? "n" : ""} <B>{permissionName(d.permission)}</B> share link.</> };
    case "link.permission_changed":
      return { icon: "link", text: <>{w} changed a share link from <B>{permissionName(d.from)}</B> to <B>{permissionName(d.to)}</B>.</> };
    case "link.revoked":
      return { icon: "x", text: <>{w} revoked a{d.permission === "editable" ? "n" : ""} <B>{permissionName(d.permission)}</B> share link.</> };
    case "link.restored":
      return { icon: "link", text: <>{w} restored a{d.permission === "editable" ? "n" : ""} <B>{permissionName(d.permission)}</B> share link.</> };
    default:
      return { icon: "activity", text: <>{w}: {row.action}</> };
  }
}

function Changes({ changes }) {
  const money = useMoney();
  const fields = Object.keys(changes || {}).sort((a, b) => {
    const ia = FIELD_ORDER.indexOf(a), ib = FIELD_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  if (!fields.length) return null;
  return (
    <ul className="activity-changes">
      {fields.map((f) => {
        const [from, to] = Array.isArray(changes[f]) ? changes[f] : [undefined, changes[f]];
        return (
          <li key={f}>
            <span className="muted">{FIELD[f] || f}:</span>{" "}
            <span className="activity-old">{fieldValue(f, from, money)}</span>
            {" → "}
            <span className="strong">{fieldValue(f, to, money)}</span>
          </li>
        );
      })}
    </ul>
  );
}

const dayKey = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
function dayTitle(key) {
  const now = new Date();
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (key === dayKey(now.toISOString())) return "Today";
  if (key === dayKey(yest.toISOString())) return "Yesterday";
  return new Date(key + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short", year: "numeric" });
}
const timeOf = (iso) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

function groupByDay(rows) {
  const days = [];
  for (const r of rows) {
    const k = dayKey(r.created_at);
    if (days.length && days[days.length - 1].key === k) days[days.length - 1].rows.push(r);
    else days.push({ key: k, rows: [r] });
  }
  return days;
}

// Owner-only change history of one trip. refreshKey changes whenever the trip data reloads,
// which re-fetches the newest page (keeping any older pages already loaded when they still connect).
export default function ActivityLog({ tripId, refreshKey }) {
  const money = useMoney();
  const [rows, setRows] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const seq = useRef(0);
  const state = useRef({ rows: null, hasMore: false });
  state.current = { rows, hasMore };

  const refresh = useCallback(async () => {
    const s = ++seq.current;
    try {
      const fresh = await loadActivity(tripId);
      if (s !== seq.current) return;
      const old = state.current;
      const minFresh = fresh.rows.length ? fresh.rows[fresh.rows.length - 1].id : null;
      // Keep older pages the user already loaded, unless more than a page of new events left a gap.
      if (fresh.hasMore && old.rows?.length && minFresh !== null && old.rows[0].id >= minFresh) {
        setRows([...fresh.rows, ...old.rows.filter((r) => r.id < minFresh)]);
        setHasMore(old.hasMore);
      } else {
        setRows(fresh.rows);
        setHasMore(fresh.hasMore);
      }
      setError("");
    } catch (e) {
      if (s === seq.current) setError(e.message);
    }
  }, [tripId]);

  useEffect(() => { refresh(); }, [refresh, refreshKey]);

  async function loadOlder() {
    if (!rows?.length) return;
    const s = seq.current;
    setLoadingMore(true);
    setMoreError("");
    try {
      const page = await loadActivity(tripId, { before: rows[rows.length - 1].id });
      if (s !== seq.current) return; // a refresh replaced the list meanwhile
      setRows((rs) => [...rs, ...page.rows.filter((r) => r.id < rs[rs.length - 1].id)]);
      setHasMore(page.hasMore);
    } catch (e) {
      setMoreError(e.message);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section className="card" aria-label="Activity">
      <div className="card-header">
        <div>
          <h2>Activity</h2>
          <p>Who changed what and when, including changes made through share links. Only you can see this.</p>
        </div>
      </div>
      {error && !rows ? (
        <Alert kind="error" role="alert">
          <strong>Couldn&apos;t load the activity.</strong> {error}{" "}
          <button type="button" className="btn-link" onClick={refresh}>Try again</button>
        </Alert>
      ) : rows === null ? (
        <div className="stack" aria-busy="true" aria-label="Loading activity">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={44} />)}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon="activity" title="No activity yet">
          Changes to this trip, its people, expenses and share links will show up here.
        </EmptyState>
      ) : (
        <div className="activity">
          {error && <Alert kind="warning" role="alert"><strong>Couldn&apos;t refresh the activity.</strong> {error}</Alert>}
          {groupByDay(rows).map((day) => (
            <div key={day.key} className="activity-day">
              <h3 className="eyebrow">{dayTitle(day.key)}</h3>
              <ol className="activity-list">
                {day.rows.map((r) => {
                  const { icon, text } = describe(r, money);
                  return (
                    <li key={r.id} className="activity-item">
                      <span className={`activity-icon${r.actor === "link" ? " via-link" : ""}`} aria-hidden="true"><Icon name={icon} size={14} /></span>
                      <div className="activity-body">
                        <div>{text}</div>
                        {r.action === "expense.edited" && <Changes changes={r.details?.changes} />}
                        <div className="activity-meta">
                          <time dateTime={r.created_at} title={new Date(r.created_at).toLocaleString("en-IN")}>{timeOf(r.created_at)}</time>
                          {r.actor === "link" && <span className="badge badge-warning"><Icon name="link" size={11} /> Via {r.link_permission === "editable" ? "editable" : "share"} link</span>}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
          {hasMore && (
            <div className="activity-more">
              {moreError && <span className="field-error"><Icon name="alert" size={12} />{moreError}</span>}
              <button type="button" className="btn btn-secondary btn-sm" onClick={loadOlder} disabled={loadingMore}>
                {loadingMore ? "Loading…" : "Load older"}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
