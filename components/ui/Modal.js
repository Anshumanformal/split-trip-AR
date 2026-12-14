"use client";

import { useEffect, useId, useRef } from "react";
import Icon from "./Icon";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

// Accessible modal: Escape / backdrop closes, focus moves in and is trapped, and returns on close.
export default function Modal({ open = true, title, description, onClose, size, children, icon, iconTone }) {
  const ref = useRef(null);
  const titleId = useId();
  const descId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement;
    const node = ref.current;
    const first = node?.querySelector("[data-autofocus]") || node?.querySelector(FOCUSABLE);
    first?.focus();
    const onKey = (ev) => {
      if (ev.key === "Escape") { ev.stopPropagation(); closeRef.current?.(); }
      if (ev.key !== "Tab" || !node) return;
      const items = [...node.querySelectorAll(FOCUSABLE)];
      if (!items.length) return;
      const [a, b] = [items[0], items[items.length - 1]];
      if (ev.shiftKey && document.activeElement === a) { ev.preventDefault(); b.focus(); }
      else if (!ev.shiftKey && document.activeElement === b) { ev.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(ev) => ev.target === ev.currentTarget && onClose?.()}>
      <section
        ref={ref} className={`modal ${size || ""}`} role="dialog" aria-modal="true"
        aria-labelledby={titleId} aria-describedby={description ? descId : undefined}
      >
        <div className="modal-head">
          <div>
            {icon && <div className={`dialog-icon ${iconTone || ""}`}><Icon name={icon} size={20} /></div>}
            <h2 id={titleId}>{title}</h2>
            {description && <p id={descId}>{description}</p>}
          </div>
          {onClose && (
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
          )}
        </div>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  );
}
