// Remembers trips and share links opened on this device (localStorage only, never sent anywhere).
const TRIPS_KEY = "splittripar.recentTrips";
const LINKS_KEY = "splittripar.recentLinks";
const MAX_LINKS = 12;
const MAX_TRIPS = 50;

function read(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

function write(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch {}
  try { window.dispatchEvent(new Event("splittripar-recent")); } catch {}
}

// { tripId: ISO time last opened }
export function recentTrips() {
  const v = read(TRIPS_KEY);
  return v && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === "string")) : {};
}

export function rememberTrip(id) {
  if (!id) return;
  const all = { ...recentTrips(), [id]: new Date().toISOString() };
  const kept = Object.entries(all).sort((a, b) => b[1].localeCompare(a[1])).slice(0, MAX_TRIPS);
  write(TRIPS_KEY, Object.fromEntries(kept));
}

// [{ token, name, permission, tripId, openedAt }], newest first
export function recentLinks() {
  const v = read(LINKS_KEY);
  return Array.isArray(v) ? v.filter((l) => l && typeof l.token === "string" && typeof l.name === "string") : [];
}

export function rememberLink(token, name, permission, tripId = null) {
  if (!token || !name) return;
  const rest = recentLinks().filter((l) => l.token !== token);
  write(LINKS_KEY, [{ token, name, permission: permission === "editable" ? "editable" : "readonly", tripId, openedAt: new Date().toISOString() }, ...rest].slice(0, MAX_LINKS));
}

export function forgetLink(token) {
  write(LINKS_KEY, recentLinks().filter((l) => l.token !== token));
}
