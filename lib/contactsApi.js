import { supabase, check } from "./supabase";

// My people (table contacts). RLS limits every query to the signed-in user's own rows.
const COLS = "id,name,family,upi_id,created_at";
export const mapContact = (c) => ({ id: c.id, name: c.name, family: c.family ?? null, upiId: c.upi_id ?? null, createdAt: c.created_at });
const row = ({ name, family, upiId }) => ({ name, family: family?.trim() || null, upi_id: upiId?.trim() || null });

export async function listContacts() {
  return check(await supabase.from("contacts").select(COLS).order("name")).map(mapContact);
}

export async function addContact(c) {
  return mapContact(check(await supabase.from("contacts").insert(row(c)).select(COLS).single()));
}

export async function updateContact(id, c) {
  const rows = check(await supabase.from("contacts").update(row(c)).eq("id", id).select(COLS));
  if (!rows.length) throw new Error("This person is no longer in My people.");
  return mapContact(rows[0]);
}

export async function removeContact(id) {
  check(await supabase.from("contacts").delete().eq("id", id));
}

// Undo of removeContact: brings them back with the same id.
export async function restoreContact(c) {
  return mapContact(check(await supabase.from("contacts").insert({ id: c.id, ...row(c), created_at: c.createdAt }).select(COLS).single()));
}

// Friendlier message for the unique-name rule.
export function contactError(e, name) {
  return /contacts_owner_name_uniq|duplicate key/i.test(e.message) ? `"${name}" is already in My people.` : e.message;
}
