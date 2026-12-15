import { familyCore, normFamily } from "./calc.js";

// "My people": the signed-in user's own list of people, reused across trips.

export const TRIP_PEOPLE_MAX = 50; // must match trip_size_guard in supabase/schema.sql
export const CONTACTS_MAX = 500; // must match contacts_normalize

// How names are compared: case, outer and repeated spaces don't matter.
export const nameKey = (name) => String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Groups My people for display and for the "Add from My people" picker: families first (A–Z),
 * then everyone without a family. Each item says whether that person is already on the trip.
 * Returns [{ key, family: string | null, items: [{ contact, inTrip }] }].
 */
export function pickerGroups(contacts, people) {
  const onTrip = new Set(people.map((p) => nameKey(p.name)));
  const byKey = new Map();
  [...contacts]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .forEach((c) => {
      const fam = normFamily(c.family);
      const key = fam ? `f:${familyCore(fam)}` : "";
      if (!byKey.has(key)) byKey.set(key, { key, family: fam || null, items: [] });
      byKey.get(key).items.push({ contact: c, inTrip: onTrip.has(nameKey(c.name)) });
    });
  const groups = [...byKey.values()];
  return [
    ...groups.filter((g) => g.family).sort((a, b) => a.family.localeCompare(b.family, undefined, { sensitivity: "base" })),
    ...groups.filter((g) => !g.family),
  ];
}

/** Filters groups by a search over name, family and UPI ID (a family match keeps the whole family). */
export function filterGroups(groups, query) {
  const q = nameKey(query);
  if (!q) return groups;
  return groups
    .map((g) => (g.family && nameKey(g.family).includes(q)
      ? g
      : { ...g, items: g.items.filter(({ contact: c }) => nameKey(c.name).includes(q) || (c.upiId || "").includes(q)) }))
    .filter((g) => g.items.length);
}
