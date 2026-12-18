"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createTrip } from "@/lib/useTrips";
import Icon from "./ui/Icon";
import Modal from "./ui/Modal";
import CurrencySelect from "./CurrencySelect";

export default function NewTripButton({ className = "btn btn-primary", label = "New trip" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(ev) {
    ev.preventDefault();
    const n = name.trim();
    if (!n) return setError("Enter a trip name.");
    setBusy(true);
    setError("");
    try {
      const trip = await createTrip(n, description, currency);
      router.push(`/trip/?id=${trip.id}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <>
      <button className={className} onClick={() => setOpen(true)}><Icon name="plus" size={16} /> {label}</button>
      {open && (
        <Modal size="sm" title="Create a trip" description="Add people and expenses next, then share a link with friends." icon="map" onClose={() => !busy && setOpen(false)}>
          <form onSubmit={submit} noValidate>
            <label className="field">
              <span>Trip name</span>
              <input data-autofocus placeholder="New trip name, e.g. Goa 2026" maxLength={60} value={name} aria-invalid={Boolean(error)} onChange={(e) => { setName(e.target.value); setError(""); }} />
              {error && <span className="field-error"><Icon name="alert" size={12} />{error}</span>}
            </label>
            <label className="field">
              <span>Description <span className="muted">(optional)</span></span>
              <textarea rows={2} maxLength={500} placeholder="Where, when, anything worth remembering" value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <label className="field">
              <span>Currency</span>
              <CurrencySelect value={currency} onChange={setCurrency} />
              <span className="field-hint">Balances and settling up are in this currency. Expenses paid in other currencies are converted.</span>
            </label>
            <div className="modal-foot">
              <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || !name.trim()}>{busy && <span className="spinner" />}{busy ? "Creating…" : "Create trip"}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
