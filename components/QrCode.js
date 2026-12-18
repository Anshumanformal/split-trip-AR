"use client";

import { useEffect, useState } from "react";

// Builds the QR matrix for `text`. qrcode-generator is loaded on demand, so pages without a QR don't pay for it.
async function makeQr(text) {
  const { default: qrcode } = await import("qrcode-generator");
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q;
}

// QR code as an SVG; always dark on white so it scans in dark mode too.
export default function QrCode({ text, label, className = "upi-qr" }) {
  const [qr, setQr] = useState(null);
  useEffect(() => {
    let live = true;
    makeQr(text).then((q) => {
      const n = q.getModuleCount();
      let d = "";
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
      if (live) setQr({ n, d });
    });
    return () => { live = false; };
  }, [text]);
  return (
    <div className={className}>
      {qr ? (
        <svg viewBox={`-4 -4 ${qr.n + 8} ${qr.n + 8}`} role="img" aria-label={label} shapeRendering="crispEdges">
          <rect x="-4" y="-4" width={qr.n + 8} height={qr.n + 8} fill="#fff" />
          <path d={qr.d} fill="#000" />
        </svg>
      ) : <span className="spinner" />}
    </div>
  );
}

// Downloads the QR code as a PNG, with up to two caption lines under it (e.g. trip name and link type).
export async function downloadQrPng(text, fileName, captions = []) {
  const q = await makeQr(text);
  const n = q.getModuleCount();
  const scale = 12, quiet = 4 * scale, size = n * scale + quiet * 2;
  const lines = captions.filter(Boolean).slice(0, 2);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size + (lines.length ? 24 + lines.length * 30 : 0);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) ctx.fillRect(quiet + c * scale, quiet + r * scale, scale, scale);
  ctx.textAlign = "center";
  lines.forEach((t, i) => {
    ctx.font = `${i ? "400 20px" : "600 24px"} system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.fillStyle = i ? "#4b5563" : "#111827";
    let s = String(t);
    while (s.length > 1 && ctx.measureText(s).width > size - 32) s = s.slice(0, -2) + "…";
    ctx.fillText(s, size / 2, size + 8 + (i + 1) * 30 - 6);
  });
  const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
