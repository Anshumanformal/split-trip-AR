"use client";

import { useRef, useState } from "react";
import { money, prettyDate } from "@/lib/format";
import { MAX_FILE_BYTES, parseTripFile } from "@/lib/tripFile";
import { importTrip } from "@/lib/tripApi";
import { looksLikeSplitwise, splitwiseToTrip } from "@/lib/splitwise";
import Icon from "./ui/Icon";
import Modal from "./ui/Modal";
import { Alert, StatCard } from "./ui/Primitives";

// Import a trip file exported from SplitTripAR, or a Splitwise group export (CSV):
// pick file -> convert/validate -> preview -> confirm.
export default function ImportTrip({ existingNames = [], onImported, className = "btn btn-secondary" }) {
  const input = useRef(null);
  const [parsed, setParsed] = useState(null); // { data, preview, fileName, source, warnings }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(""); // "" | "reading" | "importing"

  function reset() {
    if (busy === "importing") return;
    setParsed(null);
    setError("");
    if (input.current) input.current.value = "";
  }

  async function pick(ev) {
    const file = ev.target.files?.[0];
    if (!file) return;
    setParsed(null);
    setError("");
    if (file.size > MAX_FILE_BYTES) {
      ev.target.value = "";
      return setError("This file is too large (max 5 MB).");
    }
    setBusy("reading");
    try {
      const text = await file.text();
      if (looksLikeSplitwise(text)) {
        const { data, warnings } = splitwiseToTrip(text, file.name);
        setParsed({ ...parseTripFile(JSON.stringify(data)), fileName: file.name, source: "splitwise", warnings });
      } else if (/\.csv$/i.test(file.name)) {
        splitwiseToTrip(text, file.name); // throws a message explaining what this CSV is
      } else {
        setParsed({ ...parseTripFile(text), fileName: file.name, source: "file", warnings: [] });
      }
    } catch (e) {
      setError(e.message);
      ev.target.value = "";
    } finally {
      setBusy("");
    }
  }

  async function confirmImport() {
    if (!parsed || busy) return;
    setBusy("importing");
    setError("");
    try {
      const id = await importTrip(parsed.data);
      onImported(id);
    } catch (e) {
      setError(`Import failed: ${e.message}. Nothing was imported.`);
      setBusy("");
    }
  }

  const p = parsed?.preview;
  const hasFamilies = Boolean(p?.families?.some((f) => f.isFamily));
  const groupCount = p?.families?.length || 0;
  const duplicate = p && existingNames.some((n) => n.trim().toLowerCase() === p.name.toLowerCase());

  return (
    <>
      <input ref={input} type="file" accept=".json,application/json,.csv,text/csv" hidden onChange={pick} />
      <button type="button" className={className} onClick={() => input.current?.click()} disabled={Boolean(busy)} title="Import a trip file exported from SplitTripAR, or a Splitwise group export (CSV)">
        <Icon name="upload" size={16} /> {busy === "reading" ? "Reading…" : "Import trip"}
      </button>

      {(error || parsed) && (
        <Modal
          title={parsed ? `Import “${p.name}”?` : "Can't import this file"}
          description={parsed ? `From ${parsed.source === "splitwise" ? "the Splitwise export " : ""}${parsed.fileName}. It will be added as a new trip in your account.` : undefined}
          icon={parsed ? "upload" : "alert"} iconTone={parsed ? "" : "danger"} onClose={reset}
        >
          <div className="stack">
            {parsed && (
              <>
                <div className="preview-grid">
                  <StatCard label="Dates" value={p.from ? (p.from === p.to ? prettyDate(p.from) : `${prettyDate(p.from)} – ${prettyDate(p.to)}`) : "No expenses"} />
                  <StatCard label="Expenses" value={p.expenseCount} sub={p.categorised ? `${p.categorised} with a category` : undefined} />
                  <StatCard label="Total spent" value={money(p.total, p.currency)} />
                  <StatCard
                    label="People" value={p.people.length}
                    sub={hasFamilies ? `${p.people.length} ${p.people.length === 1 ? "person" : "people"} in ${groupCount} ${groupCount === 1 ? "family" : "families"}` : undefined}
                  />
                </div>
                {p.people.length > 0 && (hasFamilies ? (
                  <ul className="muted small" style={{ margin: 0, paddingLeft: "1.1em" }}>
                    {p.families.map((f, i) => (
                      <li key={i}>
                        {f.isFamily ? <><strong>{f.name}</strong> ({f.people.length}): {f.people.join(", ")}</> : f.name}
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted small">{p.people.join(", ")}</p>)}
                {parsed.source === "splitwise" && (
                  <p className="xs muted" style={{ margin: 0 }}>You can rename the trip after importing.</p>
                )}
                {parsed.warnings.map((w) => <Alert key={w} kind="warning">{w}</Alert>)}
                {duplicate && (
                  <Alert kind="info">
                    You already have a trip named “{p.name}”. Importing creates a separate copy; your existing trip won&apos;t be changed.
                  </Alert>
                )}
              </>
            )}
            {error && <Alert kind="error" role="alert">{error}</Alert>}
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-secondary" onClick={reset} disabled={busy === "importing"}>
              {parsed ? "Cancel" : "Close"}
            </button>
            {parsed && (
              <button type="button" className="btn btn-primary" onClick={confirmImport} disabled={Boolean(busy)}>
                {busy === "importing" && <span className="spinner" />}
                {busy === "importing" ? "Importing…" : "Import as new trip"}
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
