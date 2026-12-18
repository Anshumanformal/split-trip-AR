"use client";

import { useEffect, useRef, useState } from "react";
import Modal from "./ui/Modal";
import Icon from "./ui/Icon";
import { Alert } from "./ui/Primitives";
import { MAX_FILES, base64ToBlob, fileSize, isImage, prepareFile } from "@/lib/attachments";

// Receipts and bills of one expense. Contents are fetched when the dialog opens and kept
// (as object URLs) until the trip page is left.
export function useFileCache(api) {
  const cache = useRef(new Map());
  useEffect(() => () => cache.current.forEach((p) => p.then((u) => URL.revokeObjectURL(u), () => {})), []);
  return (file) => {
    let p = cache.current.get(file.id);
    if (!p) {
      p = api.getFile(file.id).then((f) => URL.createObjectURL(base64ToBlob(f.data, f.mime)));
      p.catch(() => cache.current.delete(file.id));
      cache.current.set(file.id, p);
    }
    return p;
  };
}

function FileTile({ file, getUrl, onOpen, onRemove, removing }) {
  const [url, setUrl] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    getUrl(file).then((u) => live && setUrl(u), (e) => live && setErr(e.message));
    return () => { live = false; };
  }, [file.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const image = isImage(file.mime);
  return (
    <li className="att-tile">
      <button type="button" className="att-thumb" disabled={!url} onClick={() => onOpen(file, url)} aria-label={`Open ${file.name}`}>
        {url && image ? <img src={url} alt="" /> : (
          <span className="att-placeholder">
            <Icon name={err ? "alert" : image ? "image" : "file"} size={28} />
            {!url && !err && <span className="muted">Loading…</span>}
            {!image && url && <span>PDF</span>}
          </span>
        )}
      </button>
      <div className="att-meta">
        <span className="truncate" title={file.name}>{file.name}</span>
        <span className="muted">{err ? "Couldn't load" : fileSize(file.size)}</span>
      </div>
      <div className="att-actions">
        {url && (
          <a className="icon-btn" href={url} download={file.name} title="Download" aria-label={`Download ${file.name}`}>
            <Icon name="download" size={15} />
          </a>
        )}
        {onRemove && (
          <button type="button" className="icon-btn danger" disabled={removing} title="Remove file" aria-label={`Remove ${file.name}`} onClick={() => onRemove(file)}>
            <Icon name="trash" size={15} />
          </button>
        )}
      </div>
    </li>
  );
}

// canAdd: owner or Editable link on an unlocked trip. onRemove: owner only (shows Undo).
export default function AttachmentsModal({ expense, files, canAdd, getUrl, onAdd, onRemove, onClose }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [viewing, setViewing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const input = useRef(null);
  const left = MAX_FILES - files.length;

  async function pick(list) {
    setError("");
    const chosen = [...list].slice(0, left);
    const skipped = list.length - chosen.length;
    for (const [i, f] of chosen.entries()) {
      setBusy(chosen.length > 1 ? `Uploading ${i + 1} of ${chosen.length}…` : "Uploading…");
      try {
        await onAdd(await prepareFile(f));
      } catch (e) {
        setError(e.message);
        break;
      }
    }
    if (skipped > 0) setError((e) => e || `An expense can have at most ${MAX_FILES} files, so ${skipped} ${skipped === 1 ? "wasn't" : "weren't"} added.`);
    setBusy("");
  }

  async function remove(file) {
    setRemoving(file.id);
    setError("");
    try {
      await onRemove(file);
    } catch (e) {
      setError(e.message);
    } finally {
      setRemoving(null);
    }
  }

  function open(file, url) {
    if (isImage(file.mime)) setViewing({ file, url });
    else window.open(url, "_blank", "noopener");
  }

  return (
    <>
      <Modal title="Receipts & bills" icon="paperclip" description={`For “${expense.description}”`} onClose={busy ? () => {} : onClose}>
        {error && <Alert kind="error">{error}</Alert>}
        {files.length ? (
          <ul className="att-grid">
            {files.map((f) => (
              <FileTile key={f.id} file={f} getUrl={getUrl} onOpen={open} removing={removing === f.id} onRemove={onRemove ? remove : null} />
            ))}
          </ul>
        ) : (
          <p className="muted att-empty">No receipts or bills yet.{canAdd ? " Add a photo or a PDF." : ""}</p>
        )}
        <div className="modal-foot">
          {canAdd && (
            <>
              <input
                ref={input} type="file" hidden multiple accept="image/*,application/pdf"
                onChange={(e) => { const l = e.target.files; if (l?.length) pick(l); e.target.value = ""; }}
              />
              <button type="button" className="btn btn-primary" disabled={Boolean(busy) || left <= 0} onClick={() => input.current?.click()}>
                <Icon name="upload" size={15} /> {busy || (left <= 0 ? `Limit of ${MAX_FILES} reached` : "Add photo or PDF")}
              </button>
            </>
          )}
          <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={onClose}>Done</button>
        </div>
        {canAdd && <p className="field-hint att-hint">Photos are shrunk before upload. PDFs up to 3 MB. Up to {MAX_FILES} files per expense.</p>}
      </Modal>
      {viewing && (
        <Modal title={viewing.file.name} icon="image" onClose={() => setViewing(null)}>
          <img className="att-full" src={viewing.url} alt={viewing.file.name} />
          <div className="modal-foot">
            <a className="btn btn-secondary" href={viewing.url} download={viewing.file.name}><Icon name="download" size={15} /> Download</a>
            <button type="button" className="btn btn-primary" onClick={() => setViewing(null)}>Close</button>
          </div>
        </Modal>
      )}
    </>
  );
}
