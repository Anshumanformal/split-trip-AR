// Optional profile details, stored in the signed-in user's Supabase auth metadata.

export const USERNAME_MAX = 30;

export function validateProfile({ username = "", phone = "" }) {
  const errors = {};
  const u = username.trim().replace(/\s+/g, " ");
  if (u && (u.length < 2 || u.length > USERNAME_MAX)) errors.username = `Use 2–${USERNAME_MAX} characters.`;
  else if (u && !/^[\p{L}\p{N} ._'-]+$/u.test(u)) errors.username = "Use letters, numbers, spaces, . _ ' or -.";

  const raw = phone.trim();
  const p = raw.replace(/[\s()-]/g, "");
  if (raw && !/^\+?\d{7,15}$/.test(p)) errors.phone = "Enter 7–15 digits, optionally starting with +.";

  return { errors, values: { username: u, phone: p } };
}

export function displayName(user) {
  return user?.user_metadata?.username || (user?.email || "").split("@")[0];
}
