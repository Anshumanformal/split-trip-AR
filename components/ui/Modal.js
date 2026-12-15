"use client";

import { useEffect, useId, useRef } from "react";
import Icon from "./Icon";

// Open modals, topmost last. Only the topmost one reacts to Escape, Tab and the Back button.
const stack = [];

// Browser Back closes the topmost modal instead of leaving the page. Each open modal owns
// one history entry (same URL); closing it any other way removes that entry again.
const entries = [];
let pendingBacks = 0;
let skipPops = 0;
let flushTimer;
let flushPending = false;
let listening = false;
let settleWaiters = [];

function notifySettled() {
  if (flushPending || skipPops) return;
  const ws = settleWaiters;
  settleWaiters = [];
  ws.forEach((resolve) => resolve());
}

// Resolves once the history entries of closed modals have been removed. Navigate only after this:
// a pending history.go(-n) landing after router.push/replace would send the user back to this page.
export function historySettled() {
  if (!flushPending && !skipPops) return Promise.resolve();
  return new Promise((resolve) => {
    settleWaiters.push(resolve);
    setTimeout(() => { skipPops = 0; flushPending = false; notifySettled(); }, 1000); // popstate never arrived
  });
}

function pushEntry(id) {
  const state = { ...window.history.state, __modal: id };
  // An entry about to be removed is reused, so a modal that opens right after another closes stays in sync.
  if (pendingBacks) { pendingBacks--; window.history.replaceState(state, ""); } else window.history.pushState(state, "");
  entries.push(id);
}

// History entries are interchangeable (same URL), so closing any modal, even one below the top,
// removes the newest entry: the number of modal entries always matches the number of open modals.
function dropEntry(id) {
  const i = entries.lastIndexOf(id);
  if (i < 0) return;
  entries.splice(i, 1);
  pendingBacks++;
  flushPending = true;
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    const n = pendingBacks;
    pendingBacks = 0;
    flushPending = false;
    if (!n || window.history.state?.__modal == null) { notifySettled(); return; } // the page has navigated meanwhile
    skipPops++;
    window.history.go(-n);
  }, 0);
}

function onPopState() {
  if (skipPops) { skipPops--; notifySettled(); return; }
  const id = entries.pop();
  const top = stack[stack.length - 1];
  if (!id || !top) return;
  // Keep an entry for the modal until it actually closes: a close guard (e.g. "Discard changes?") may keep it open.
  pushEntry(top.id);
  top.close();
}

// Page scrolling is disabled while any modal is open and restored when the last one closes,
// whatever order they close in.
let openCount = 0;
let savedOverflow = "";
function lockScroll() {
  if (openCount++ === 0) { savedOverflow = document.body.style.overflow; document.body.style.overflow = "hidden"; }
}
function unlockScroll() {
  if (openCount > 0 && --openCount === 0) document.body.style.overflow = savedOverflow;
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

// Accessible modal: Escape / backdrop / browser Back closes, focus moves in and is trapped, and returns on close.
export default function Modal({ open = true, title, description, onClose, size, children, icon, iconTone }) {
  const ref = useRef(null);
  const titleId = useId();
  const descId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const self = { id: titleId, close: () => closeRef.current?.() };
    stack.push(self);
    if (!listening) { window.addEventListener("popstate", onPopState); listening = true; }
    pushEntry(self.id);
    const isTop = () => stack[stack.length - 1] === self;
    self.prev = document.activeElement;
    const node = ref.current;
    const first = node?.querySelector("[data-autofocus]") || node?.querySelector(FOCUSABLE);
    first?.focus();
    const onKey = (ev) => {
      if (!isTop()) return;
      if (ev.key === "Escape") { ev.stopPropagation(); closeRef.current?.(); }
      if (ev.key !== "Tab" || !node) return;
      const items = [...node.querySelectorAll(FOCUSABLE)];
      if (!items.length) return;
      const [a, b] = [items[0], items[items.length - 1]];
      // Focus outside the dialog (e.g. body or a toast): bring it back in instead of letting Tab escape.
      if (!node.contains(document.activeElement)) { ev.preventDefault(); (ev.shiftKey ? b : a).focus(); }
      else if (ev.shiftKey && document.activeElement === a) { ev.preventDefault(); b.focus(); }
      else if (!ev.shiftKey && document.activeElement === b) { ev.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey);
    lockScroll();
    return () => {
      const wasTop = isTop();
      const i = stack.indexOf(self);
      stack.splice(i, 1);
      // Closing underneath another modal: the one above would return focus into this one, so hand it ours.
      const above = stack[i];
      if (!wasTop && above && node?.contains(above.prev)) above.prev = self.prev;
      dropEntry(self.id);
      document.removeEventListener("keydown", onKey);
      unlockScroll();
      // A modal closing underneath another one must not pull focus out of the one on top.
      if (wasTop) self.prev?.focus?.();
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
