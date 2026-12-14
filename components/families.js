import { familyKey, groupFamilies, normFamily } from "@/lib/calc";

// UI helpers for families. Grouping and maths live in lib/calc; this only builds labels and lookups.
// A person without a family is a "family" of 1 and is always shown under their own name.

export const headcount = (n) => `${n} ${n === 1 ? "person" : "people"}`;

// "Sharma" -> "Sharma family"; a name that already ends in "family" is left as is; singles keep their name.
export function familyLabel(g) {
  if (!g) return "(removed)";
  return g.isFamily && !/\bfamily$/i.test(g.name) ? `${g.name} family` : g.name;
}

// Lookups over groupFamilies(people): groups in people order, group by key, group of a person.
export function familyIndex(people) {
  const groups = groupFamilies(people);
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const byPerson = new Map(people.map((p) => [p.id, byKey.get(familyKey(p))]));
  return {
    groups,
    byKey,
    hasFamilies: groups.some((g) => g.isFamily),
    labelOfKey: (key) => familyLabel(byKey.get(key)),
    groupOf: (personId) => byPerson.get(personId),
    labelOf: (personId) => familyLabel(byPerson.get(personId)),
    // Representative used to record a family-to-family payment: its first member in people order.
    rep: (key) => byKey.get(key)?.memberIds[0],
  };
}

// Distinct family names already used on the trip (for suggestions), in first-seen order.
export function familyNames(people) {
  const seen = new Map();
  people.forEach((p) => {
    const n = normFamily(p.family);
    if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
  });
  return [...seen.values()];
}
