"use client";

import { createContext, useCallback, useContext, useState } from "react";
import Modal from "./Modal";

const ConfirmContext = createContext(async () => false);

// const ok = await confirm({ title, message, confirmLabel, tone: "danger" | "warning" | "primary", icon, requireText })
// requireText: the user must type this exact text first (for actions that can't be undone).
export function ConfirmProvider({ children }) {
  const [req, setReq] = useState(null);
  const [typed, setTyped] = useState("");

  const confirm = useCallback((opts) => new Promise((resolve) => { setTyped(""); setReq({ ...opts, resolve }); }), []);
  const close = (value) => {
    req?.resolve(value);
    setReq(null);
  };

  const tone = req?.tone || "primary";
  // Destructive dialogs start on Cancel, so a stray Enter or double click doesn't confirm.
  const focusCancel = tone === "danger" && !req?.requireText;
  const blocked = Boolean(req?.requireText) && typed.trim() !== req.requireText.trim();
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {req && (
        <Modal size="sm" title={req.title} onClose={() => close(false)} icon={req.icon} iconTone={tone === "primary" ? "" : tone}>
          <form onSubmit={(ev) => { ev.preventDefault(); if (!blocked) close(true); }}>
            {req.message && <div className="dialog-message">{req.message}</div>}
            {req.requireText && (
              <label className="field" style={{ marginTop: "var(--space-4)" }}>
                <span>Type <strong className="strong">{req.requireText}</strong> to confirm</span>
                <input data-autofocus autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
              </label>
            )}
            <div className="modal-foot">
              <button type="button" className="btn btn-secondary" data-autofocus={focusCancel || undefined} onClick={() => close(false)}>{req.cancelLabel || "Cancel"}</button>
              <button
                type="submit" data-autofocus={req.requireText || focusCancel ? undefined : true} disabled={blocked}
                className={`btn ${tone === "danger" ? "btn-danger" : "btn-primary"}`}
              >
                {req.confirmLabel || "Confirm"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}

export const useConfirm = () => useContext(ConfirmContext);
