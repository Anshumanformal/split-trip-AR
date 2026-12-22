"use client";

import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import { parseDate, prettyDate, typingDate } from "@/lib/format";

// A date field that always reads dd/mm/yyyy, whatever the browser's language. Type the date,
// or tap the calendar for the device's own picker. value / onChange use "yyyy-mm-dd" ("" when
// the text isn't a full, real date yet, so forms can flag it).
export default function DateInput({ value, onChange, invalid, required, small, className = "", "aria-label": ariaLabel, ...rest }) {
  const [text, setText] = useState(() => prettyDate(value));
  const picker = useRef(null);

  // Follow changes made from outside (reset, Today button, calendar), but don't wipe half-typed text.
  useEffect(() => {
    setText((t) => ((parseDate(t) ?? "") === (value || "") ? t : prettyDate(value)));
  }, [value]);

  function type(e) {
    const next = typingDate(text, e.target.value);
    setText(next);
    const iso = parseDate(next) ?? "";
    if (iso !== (value || "")) onChange(iso);
  }

  function openPicker() {
    try { picker.current?.showPicker?.(); } catch { /* older browsers open it on tap anyway */ }
  }

  return (
    <div className={`date-input${small ? " small" : ""} ${className}`}>
      <input
        type="text" inputMode="numeric" autoComplete="off" placeholder="dd/mm/yyyy" maxLength={10}
        value={text} onChange={type} onBlur={() => { const iso = parseDate(text); if (iso) setText(prettyDate(iso)); }}
        required={required} aria-invalid={invalid ? true : undefined} aria-label={ariaLabel} className={small ? "input-sm" : ""} {...rest}
      />
      <span className="date-input-cal">
        <Icon name="calendar" size={small ? 14 : 16} />
        <input
          ref={picker} type="date" tabIndex={-1} aria-label="Pick from calendar" value={value || ""}
          onClick={openPicker} onChange={(e) => { if (e.target.value) { setText(prettyDate(e.target.value)); onChange(e.target.value); } }}
        />
      </span>
    </div>
  );
}
