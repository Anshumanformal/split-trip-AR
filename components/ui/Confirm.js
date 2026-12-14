"use client";

import { createContext, useCallback, useContext, useState } from "react";
import Modal from "./Modal";

const ConfirmContext = createContext(async () => false);

// const ok = await confirm({ title, message, confirmLabel, tone: "danger" | "warning" | "primary", icon })
export function ConfirmProvider({ children }) {
  const [req, setReq] = useState(null);

  const confirm = useCallback((opts) => new Promise((resolve) => setReq({ ...opts, resolve })), []);
  const close = (value) => {
    req?.resolve(value);
    setReq(null);
  };

  const tone = req?.tone || "primary";
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {req && (
        <Modal size="sm" title={req.title} onClose={() => close(false)} icon={req.icon} iconTone={tone === "primary" ? "" : tone}>
          {req.message && <div className="dialog-message">{req.message}</div>}
          <div className="modal-foot">
            <button type="button" className="btn btn-secondary" onClick={() => close(false)}>{req.cancelLabel || "Cancel"}</button>
            <button
              type="button" data-autofocus className={`btn ${tone === "danger" ? "btn-danger" : "btn-primary"}`}
              onClick={() => close(true)}
            >
              {req.confirmLabel || "Confirm"}
            </button>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}

export const useConfirm = () => useContext(ConfirmContext);
