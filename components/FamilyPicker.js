"use client";

import { useId, useState } from "react";
import { normFamily } from "@/lib/calc";
import Icon from "./ui/Icon";
import { familyLabel, matchFamilies } from "./families";

export { resolveFamily } from "./families";

const label = (name) => familyLabel({ isFamily: true, name });

// Select-or-create combobox for a family. value: { text, createNew }.
export default function FamilyPicker({ value, onChange, names, inputRef, onEscape, className = "", ...inputProps }) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = normFamily(value.text);
  const { exact, similar } = matchFamilies(typed, names);
  const options = [
    ...(exact ? [exact] : []),
    ...similar,
  ].map((name) => ({ name, create: false }));
  if (typed && !exact) options.push({ name: typed, create: true });
  const show = open && options.length > 0;

  function pick(o) {
    onChange({ text: o.name, createNew: o.create });
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(e) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!show) return setOpen(true);
      const d = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a + d + options.length) % options.length);
    } else if (e.key === "Enter" && show && active >= 0) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === "Escape") {
      if (show) {
        e.stopPropagation();
        setOpen(false);
      } else if (onEscape) {
        e.stopPropagation();
        onEscape();
      }
    }
  }

  return (
    <div className={`combo ${className}`}>
      <input
        {...inputProps}
        ref={inputRef}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={show}
        aria-controls={listId}
        aria-activedescendant={show && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        maxLength={40}
        value={value.text}
        onChange={(e) => { onChange({ text: e.target.value, createNew: false }); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {show && (
        <ul className="combo-list" id={listId} role="listbox" aria-label="Families">
          {options.map((o, i) => (
            <li
              key={(o.create ? "+" : "") + o.name}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`combo-option ${i === active ? "active" : ""} ${o.create ? "create" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o)}
            >
              <Icon name={o.create ? "plus" : "users"} size={14} />
              <span className={o.create ? "" : "truncate"}>{o.create ? <>Create new family &ldquo;{label(o.name)}&rdquo;</> : label(o.name)}</span>
              {!o.create && o.name === exact && <Icon name="check" size={14} className="combo-check" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
