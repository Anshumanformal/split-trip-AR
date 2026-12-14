"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import Icon from "./Icon";

const ToastContext = createContext(() => {});

const LIFETIME = { ok: 3500, error: 6000, action: 10000 };

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const seq = useRef(0);
  const timers = useRef(new Map());

  const dismiss = useCallback((id) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);
  const schedule = useCallback((id, ms) => {
    clearTimeout(timers.current.get(id));
    timers.current.set(id, setTimeout(() => dismiss(id), ms));
  }, [dismiss]);

  const toast = useCallback((text, kind = "ok", opts = {}) => {
    const id = ++seq.current;
    const ms = opts.action ? LIFETIME.action : LIFETIME[kind] || LIFETIME.ok;
    setToasts((t) => [...t.slice(-2), { id, text, kind, action: opts.action, ms }]);
    schedule(id, ms);
  }, [schedule]);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="toasts" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <div
            key={t.id} className={`toast ${t.kind === "error" ? "toast-error" : "toast-ok"}`} role={t.kind === "error" ? "alert" : "status"}
            // Keep the toast (and its Undo) on screen while the pointer or focus is on it.
            onMouseEnter={() => clearTimeout(timers.current.get(t.id))} onMouseLeave={() => schedule(t.id, t.ms)}
            onFocus={() => clearTimeout(timers.current.get(t.id))} onBlur={() => schedule(t.id, t.ms)}
          >
            <Icon name={t.kind === "error" ? "alert" : "checkCircle"} />
            <span className="grow">{t.text}</span>
            {t.action && (
              <button
                type="button" className="toast-action"
                onClick={() => { dismiss(t.id); t.action.onClick(); }} // dismiss first: one click = one undo
              >
                {t.action.label}
              </button>
            )}
            <button className="icon-btn" style={{ color: "inherit" }} aria-label="Dismiss" onClick={() => dismiss(t.id)}>
              <Icon name="x" size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// toast(text, "ok" | "error", { action: { label, onClick } })
export const useToast = () => useContext(ToastContext);
