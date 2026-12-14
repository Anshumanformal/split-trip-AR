import { familyCore, familyKey, groupFamilies, normFamily } from "../lib/calc.js";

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

// Distinct families already on the trip (for the picker), in first-seen order. Names that
// are the same family ("Anshu" / "anshu family") appear once, with the first spelling.
export function familyNames(people) {
  const seen = new Map();
  people.forEach((p) => {
    const n = normFamily(p.family);
    if (n && !seen.has(familyCore(n))) seen.set(familyCore(n), n);
  });
  return [...seen.values()];
}

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// Compares what was typed with the trip's families.
// exact: the existing family it is (ignoring case, spaces and a trailing "family"), if any.
// similar: other families it could be meant as (contains / is contained in it, or a 1-2 letter typo).
export function matchFamilies(typed, names) {
  const core = familyCore(typed);
  if (!core) return { exact: null, similar: names };
  const exact = names.find((n) => familyCore(n) === core) ?? null;
  const similar = names.filter((n) => {
    if (n === exact) return false;
    const c = familyCore(n);
    if (c.includes(core) || core.includes(c)) return true;
    const longest = Math.max(c.length, core.length);
    return longest >= 4 && editDistance(c, core) <= (longest >= 8 ? 2 : 1);
  });
  return { exact, similar };
}

// Turns a family picker value ({ text, createNew }) into the family to save. A name close to
// an existing family ("Anshu" vs "Anshu family", "Sharmaa" vs "Sharma") is only saved as a
// new family once the user has picked "Create new family"; until then it is an error.
export function resolveFamily({ text, createNew }, names) {
  const n = normFamily(text);
  if (!n) return { family: null };
  const { exact, similar } = matchFamilies(n, names);
  if (exact) return { family: exact };
  if (similar.length && !createNew) {
    const list = similar.map((s) => `"${familyLabel({ isFamily: true, name: s })}"`).join(" or ");
    return { error: `Did you mean ${list}? Pick it from the list, or choose "Create new family".` };
  }
  return { family: n };
}
