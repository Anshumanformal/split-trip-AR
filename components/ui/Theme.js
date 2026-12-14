"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";

const KEY = "splittrip-theme"; // "light" | "dark" | "system"
const ThemeContext = createContext({ theme: "system", resolved: "light", setTheme: () => {} });

// Runs before React hydrates (inlined in <head>) so the page never flashes the wrong theme.
export const themeScript = `(function(){try{var t=localStorage.getItem("${KEY}")||"system";var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light";}catch(e){}})();`;

function resolve(theme) {
  if (theme !== "system") return theme;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeProvider({ children }) {
  // null until the saved theme is read, so we never apply a default over the one themeScript set pre-paint.
  const [theme, setThemeState] = useState(null);
  const [resolved, setResolved] = useState("light");

  useEffect(() => {
    let saved = "system";
    try { saved = localStorage.getItem(KEY) || "system"; } catch {}
    setThemeState(saved);
  }, []);

  useEffect(() => {
    if (theme === null) return;
    const apply = () => {
      const r = resolve(theme);
      document.documentElement.dataset.theme = r;
      setResolved(r);
    };
    apply();
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  const setTheme = useCallback((t) => {
    setThemeState(t);
    try { localStorage.setItem(KEY, t); } catch {}
  }, []);

  return <ThemeContext.Provider value={{ theme: theme ?? "system", resolved, setTheme }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
