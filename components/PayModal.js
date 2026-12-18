"use client";

import { useEffect, useMemo, useState } from "react";
import { useMoney } from "@/lib/useMoney";
import { detectPlatform, iosAppLinks, normUpi, upiError, upiLink } from "@/lib/upi";
import Modal from "./ui/Modal";
import Icon from "./ui/Icon";
import { Field } from "./ui/Primitives";

// QR code of a UPI link, for paying from another phone. Loaded on demand; always dark on white so it scans.
function UpiQr({ text }) {
  const [qr, setQr] = useState(null);
  useEffect(() => {
    let live = true;
    import("qrcode-generator").then(({ default: qrcode }) => {
      const q = qrcode(0, "M");
      q.addData(text);
      q.make();
      const n = q.getModuleCount();
      let d = "";
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
      if (live) setQr({ n, d });
    });
    return () => { live = false; };
  }, [text]);
  return (
    <div className="upi-qr">
      {qr ? (
        <svg viewBox={`-4 -4 ${qr.n + 8} ${qr.n + 8}`} role="img" aria-label="UPI payment QR code" shapeRendering="crispEdges">
          <rect x="-4" y="-4" width={qr.n + 8} height={qr.n + 8} fill="#fff" />
          <path d={qr.d} fill="#000" />
        </svg>
      ) : <span className="spinner" />}
    </div>
  );
}

function CopyRow({ label, value, display }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      window.prompt(`Copy the ${label.toLowerCase()}:`, value);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return (
    <div className="upi-copy-row">
      <div style={{ minWidth: 0 }}>
        <div className="xs muted">{label}</div>
        <div className="strong truncate tabular">{display ?? value}</div>
      </div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}>
        <Icon name={copied ? "check" : "copy"} size={14} /> {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

// Pay one suggested settle-up payment through a UPI app. The app can't see whether the payment
// went through, so the payer confirms it here, and the owner can then mark it as paid.
// s: { from, to, amt (paise) } between family keys. payee: { id, name, upiId } of the receiving family
// member whose UPI ID is used (or the family's first member when nobody has one saved).
// canSaveUpi: may save a UPI ID for someone who has none. canReplaceUpi (owner): may also change a saved one.
// onMarkPaid: set when the viewer may mark payments as paid (owner, open trip).
export default function PayModal({ s, fromName, toName, payee, tripName, canSaveUpi, canReplaceUpi, onSaveUpi, onMarkPaid, onClose }) {
  const money = useMoney();
  const platform = useMemo(() => detectPlatform(), []);
  const saved = payee.upiId || "";
  const [upi, setUpi] = useState(saved); // the UPI ID used for this payment
  const [editing, setEditing] = useState(!saved);
  const [input, setInput] = useState("");
  const canSave = saved ? canReplaceUpi : canSaveUpi;
  const [save, setSave] = useState(Boolean(canSave));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false); // a UPI app was opened
  const [showQr, setShowQr] = useState(platform === "desktop");
  const amount = s.amt / 100;
  const params = { upi, name: payee.name, amount, note: `SplitTripAR: ${tripName}` };

  async function useUpi(ev) {
    ev.preventDefault();
    const err = upiError(input);
    if (err) return setError(err);
    const value = normUpi(input);
    if (save && canSave && value !== saved) {
      setBusy(true);
      try {
        await onSaveUpi(payee.id, value);
      } catch (e) {
        setBusy(false);
        return setError(e.message);
      }
      setBusy(false);
    }
    setUpi(value);
    setEditing(false);
    setError("");
  }

  async function markPaid() {
    setBusy(true);
    try {
      await onMarkPaid();
    } finally {
      setBusy(false);
    }
    onClose();
  }

  return (
    <Modal title={`Pay ${toName}`} description={`${fromName} pays ${toName} ${money(amount)}.`} onClose={onClose} icon="wallet">
      {editing ? (
        <form onSubmit={useUpi} noValidate className="stack">
          <Field
            label={`${payee.name}'s UPI ID`} error={error}
            hint={saved ? "(for this payment)" : "(ask them, e.g. 98xxxxxx10@ybl)"}
          >
            <input
              data-autofocus type="text" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              maxLength={100} placeholder="name@bank" value={input} aria-invalid={Boolean(error)}
              onChange={(e) => { setInput(e.target.value); setError(""); }}
            />
          </Field>
          {canSave ? (
            <label className="check">
              <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
              <span className="small">
                {saved ? `Replace ${payee.name}'s saved UPI ID` : `Save for ${payee.name}, so nobody has to ask again`}
                <span className="xs muted" style={{ display: "block" }}>Anyone who can view this trip, including share links, can see it.</span>
              </span>
            </label>
          ) : (
            <p className="xs muted">{saved ? "Only used for this payment." : "Only used for this payment. Ask the trip owner to save it for next time."}</p>
          )}
          <div className="modal-foot">
            {saved && <button type="button" className="btn btn-ghost" onClick={() => { setEditing(false); setError(""); }} disabled={busy}>Back</button>}
            <button className="btn btn-primary" disabled={busy}>{busy && <span className="spinner" />} Continue</button>
          </div>
        </form>
      ) : (
        <div className="stack">
          <div className="upi-details">
            <CopyRow label="Amount" value={amount.toFixed(2)} display={money(amount)} />
            <CopyRow label={`UPI ID of ${payee.name}`} value={upi} />
          </div>

          {platform === "android" && (
            <a className="btn btn-primary btn-block" href={upiLink(params)} onClick={() => setOpened(true)}>
              <Icon name="wallet" size={16} /> Pay {money(amount)} with a UPI app
            </a>
          )}
          {platform === "ios" && (
            <div>
              <div className="eyebrow" style={{ marginBottom: "var(--space-2)" }}>Pay {money(amount)} with</div>
              <div className="upi-apps">
                {iosAppLinks(params).map((a) => (
                  <a key={a.name} className="btn btn-secondary" href={a.href} onClick={() => setOpened(true)}>{a.name}</a>
                ))}
              </div>
            </div>
          )}

          {showQr ? (
            <div className="upi-qr-wrap">
              <UpiQr text={upiLink(params)} />
              <p className="xs muted">Scan with any UPI app (Google Pay, PhonePe, Paytm, BHIM…) to pay {money(amount)}.</p>
            </div>
          ) : (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowQr(true)}><Icon name="eye" size={14} /> Show QR code for another phone</button>
          )}

          <p className="xs muted">
            If the app refuses the request, copy the UPI ID and amount and pay from the app directly.{" "}
            <button type="button" className="link-btn" onClick={() => { setInput(upi); setEditing(true); }}>Use a different UPI ID</button>
          </p>

          <div className={`upi-confirm ${opened ? "is-active" : ""}`}>
            <div className="strong small">Did the payment go through?</div>
            {onMarkPaid ? (
              <p className="xs muted">Check your UPI app first. Marking it as paid updates everyone's balances.</p>
            ) : (
              <p className="xs muted">Only the trip owner can mark it as paid. Let them know once it&apos;s done.</p>
            )}
            <div className="modal-foot" style={{ paddingTop: "var(--space-3)" }}>
              <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>{onMarkPaid ? "Not yet" : "Close"}</button>
              {onMarkPaid && (
                <button type="button" className={`btn ${opened ? "btn-primary" : "btn-secondary"}`} onClick={markPaid} disabled={busy}>
                  {busy ? <span className="spinner" /> : <Icon name="checkCircle" size={14} />} Yes, mark as paid
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
