"use client";

import { useEffect, useId, useRef, useState } from "react";

// Dropdown menu. `trigger` receives props to spread on the button; `children(close)` renders items.
export default function Menu({ trigger, children, up = false, label }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (ev) => !ref.current?.contains(ev.target) && setOpen(false);
    const onKey = (ev) => {
      if (ev.key === "Escape") { setOpen(false); ref.current?.querySelector("[aria-haspopup]")?.focus(); }
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        const items = [...(ref.current?.querySelectorAll(".menu-item") || [])];
        if (!items.length) return;
        ev.preventDefault();
        const i = items.indexOf(document.activeElement);
        items[(i + (ev.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    ref.current?.querySelector(".menu-item")?.focus();
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Selecting an item returns focus to the trigger first, so a dialog the item opens
  // records the trigger as the element to return focus to when it closes.
  const close = () => { setOpen(false); ref.current?.querySelector("[aria-haspopup]")?.focus(); };
  return (
    <div className="menu" ref={ref}>
      {trigger({ "aria-haspopup": "menu", "aria-expanded": open, "aria-controls": id, onClick: () => setOpen((o) => !o) })}
      {open && (
        <div className={`menu-list ${up ? "up" : ""}`} role="menu" id={id} aria-label={label}>
          {children(close)}
        </div>
      )}
    </div>
  );
}
