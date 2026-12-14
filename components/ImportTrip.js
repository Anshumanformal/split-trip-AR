"use client";

import { useRef, useState } from "react";
import { money, prettyDate } from "@/lib/format";
import { MAX_FILE_BYTES, parseTripFile } from "@/lib/tripFile";
import { importTrip } from "@/lib/tripApi";

// Import a trip file exported from SplitTripAR: pick file -> validate -> preview -> confirm.
export default function ImportTrip({ existingNames = [], onImported }) {
  const input = useRef(null);
  const [parsed, setParsed] = useState(null); // { data, preview, fileName }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(""); // "" | "reading" | "importing"

  function reset() {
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
      const result = parseTripFile(await file.text());
      setParsed({ ...result, fileName: file.name });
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
  const duplicate = p && existingNames.some((n) => n.trim().toLowerCase() === p.name.toLowerCase());

  return (
    <div className="stack">
      <input ref={input} type="file" accept=".json,application/json" hidden onChange={pick} />
      <div className="row wrap">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => input.current?.click()} disabled={Boolean(busy)}>
          {busy === "reading" ? "Reading…" : "⬆ Import trip"}
        </button>
        <span className="muted small">Got a trip file from a friend? Import it as a new trip in your account.</span>
      </div>

      {(error || parsed) && (
        <div className="card import-preview">
          {parsed && (
            <>
              <div className="row between wrap">
                <h2>Import “{p.name}”?</h2>
                <span className="muted small">{parsed.fileName}</span>
              </div>
              <div className="preview-grid">
                <div className="stat">
                  <span className="stat-label">Dates</span>
                  <span className="stat-value small-value">
                    {p.from ? (p.from === p.to ? prettyDate(p.from) : `${prettyDate(p.from)} – ${prettyDate(p.to)}`) : "No expenses"}
                  </span>
                </div>
                <div className="stat">
                  <span className="stat-label">Expenses</span>
                  <span className="stat-value">{p.expenseCount}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Total spent</span>
                  <span className="stat-value">{money(p.total)}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">People</span>
                  <span className="stat-value">{p.people.length}</span>
                </div>
              </div>
              {p.people.length > 0 && <p className="muted small">{p.people.join(", ")}</p>}
              {duplicate && (
                <p className="alert alert-info">
                  You already have a trip named “{p.name}”. Importing creates a separate copy; your existing trip won&apos;t be changed.
                </p>
              )}
            </>
          )}
          {error && <p className="alert alert-error">{error}</p>}
          <div className="row end">
            <button type="button" className="btn btn-ghost" onClick={reset} disabled={busy === "importing"}>
              {parsed ? "Cancel" : "Close"}
            </button>
            {parsed && (
              <button type="button" className="btn btn-primary" onClick={confirmImport} disabled={Boolean(busy)}>
                {busy === "importing" ? "Importing…" : "Import as new trip"}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
