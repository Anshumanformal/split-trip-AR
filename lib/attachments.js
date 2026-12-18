// Receipts and bills attached to expenses. Photos are shrunk in the browser before upload
// (also turns HEIC and other photo formats the browser can open into JPEG); PDFs go as they are.
export const MAX_FILES = 5;
export const MAX_PDF = 3 * 1024 * 1024;
export const MAX_IMAGE = 2 * 1024 * 1024;
const MAX_SIDE = 1600;

export const isImage = (mime) => typeof mime === "string" && mime.startsWith("image/");

export function fileSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const baseName = (name) => (name || "file").replace(/\.[^.]+$/, "").slice(0, 100) || "file";

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(",") + 1));
    r.onerror = () => reject(new Error("The file couldn't be read."));
    r.readAsDataURL(blob);
  });
}

export function base64ToBlob(data, mime) {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This photo format isn't supported here. Try a JPEG or PNG.")); };
    img.src = url;
  });
}

async function shrink(file) {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // transparent PNGs would turn black as JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const q of [0.8, 0.6, 0.45]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", q));
    if (blob && blob.size <= MAX_IMAGE) return blob;
  }
  throw new Error("This photo is too large, even after shrinking.");
}

// File from an <input type="file"> -> { name, mime, data (base64), size } ready to upload.
export async function prepareFile(file) {
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (pdf) {
    if (file.size > MAX_PDF) throw new Error(`“${file.name}” is ${fileSize(file.size)}. PDFs can be up to 3 MB.`);
    return { name: file.name, mime: "application/pdf", data: await blobToBase64(file), size: file.size };
  }
  if (!isImage(file.type) && !/\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(file.name)) {
    throw new Error(`“${file.name}” can't be attached. Use a photo or a PDF.`);
  }
  const blob = await shrink(file);
  return { name: `${baseName(file.name)}.jpg`, mime: "image/jpeg", data: await blobToBase64(blob), size: blob.size };
}
