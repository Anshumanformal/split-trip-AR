"use client";

import { useMemo, useState } from "react";
import { useAuth } from "./AuthProvider";
import Icon from "./ui/Icon";
import Modal from "./ui/Modal";
import { useToast } from "./ui/Toast";
import { money } from "@/lib/format";
import { displayName } from "@/lib/profile";
import { buildCombinedReport, buildTripReport } from "@/lib/report";

function useOwner() {
  const { user } = useAuth() || {};
  return user ? displayName(user) : "";
}

// Downloads the analytics report for a single trip.
export function TripReportButton({ getTrip, className = "btn btn-secondary", label = "Download report" }) {
  const toast = useToast();
  const owner = useOwner();
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const trip = await getTrip();
      const { downloadReportPdf } = await import("@/lib/reportPdf");
      await downloadReportPdf(buildTripReport(trip), { owner });
      toast("Trip report downloaded.");
    } catch (e) {
      toast(`Couldn't create the report: ${e.message}`, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button className={className} onClick={run} disabled={busy}>
      {busy ? <span className="spinner" /> : <Icon name="pieChart" size={16} />} {busy ? "Preparing…" : label}
    </button>
  );
}

// On-demand combined report across the trips the user picks. Only produced as a PDF.
export function CombinedReportButton({ trips, className = "btn btn-secondary" }) {
  const toast = useToast();
  const owner = useOwner();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const list = trips || [];

  const chosen = useMemo(() => list.filter((t) => picked.has(t.id)), [list, picked]);
  const expenseCount = chosen.reduce((s, t) => s + t.spend.length, 0);
  const total = chosen.reduce((s, t) => s + t.total, 0);
  const currencies = [...new Set(chosen.map((t) => t.currency || "INR"))];
  const mixed = currencies.length > 1;

  function show() {
    setPicked(new Set(list.map((t) => t.id)));
    setOpen(true);
  }
  const toggle = (id) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function download() {
    setBusy(true);
    try {
      const { downloadReportPdf } = await import("@/lib/reportPdf");
      await downloadReportPdf(buildCombinedReport(chosen), { owner });
      toast("Combined report downloaded.");
      setOpen(false);
    } catch (e) {
      toast(`Couldn't create the report: ${e.message}`, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className={className} onClick={show} disabled={!list.length} title={list.length ? undefined : "Create a trip first"}>
        <Icon name="pieChart" size={16} /> Combined report
      </button>
      {open && (
        <Modal
          title="Combined expense report" icon="pieChart" onClose={() => !busy && setOpen(false)}
          description="Analytics across several trips, downloaded as a PDF. Each trip's own dashboard stays inside the trip."
        >
          <div className="row" style={{ justifyContent: "space-between", marginBottom: "var(--space-2)" }}>
            <span className="small strong">Trips to include</span>
            <span className="row" style={{ gap: "var(--space-2)" }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(new Set(list.map((t) => t.id)))}>Select all</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(new Set())}>Clear</button>
            </span>
          </div>
          <div className="report-picker" role="group" aria-label="Trips to include">
            {list.map((t) => (
              <label key={t.id} className="check report-pick">
                <input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t.id)} />
                <span className="truncate" style={{ flex: 1 }}>{t.name}{t.isLocked && <span className="muted xs"> · Locked</span>}</span>
                <span className="muted small tabular">{t.spend.length} exp · {money(t.total, t.currency)}</span>
              </label>
            ))}
          </div>
          <div className="report-preview" aria-live="polite">
            <div><span className="eyebrow">Trips</span><strong className="tabular">{chosen.length}</strong></div>
            <div><span className="eyebrow">Expenses</span><strong className="tabular">{expenseCount}</strong></div>
            <div><span className="eyebrow">Total</span><strong className="tabular">{mixed ? "—" : money(total, currencies[0])}</strong></div>
          </div>
          {mixed && (
            <div className="alert alert-warning" role="alert" style={{ marginTop: "var(--space-3)" }}>
              <Icon name="alert" /><div className="alert-body">These trips use different currencies ({currencies.join(", ")}). Pick trips with the same currency.</div>
            </div>
          )}
          <p className="xs muted" style={{ marginTop: "var(--space-3)" }}>
            Includes totals, trip comparison, spending over time, families and people across trips (matched by name), largest expenses, and balances with settle-up for every trip.
          </p>
          <div className="modal-foot">
            <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" onClick={download} disabled={busy || !chosen.length || !expenseCount || mixed}>
              {busy ? <span className="spinner" /> : <Icon name="download" size={16} />} {busy ? "Preparing…" : "Download PDF"}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
