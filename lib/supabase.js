import { createClient } from "@supabase/supabase-js";
import { shareLinkPath } from "./share";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const isConfigured = Boolean(url && key && !url.includes("YOUR-PROJECT"));
export const supabase = isConfigured ? createClient(url, key) : null;

export const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

export function appUrl(path = "/") {
  return window.location.origin + basePath + path;
}

export function shareUrl(token) {
  return appUrl(shareLinkPath(token));
}

export function check({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}
