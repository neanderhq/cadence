import { themeKey } from "../../house/theme";

/** Where an earlier version kept the choice. The root layout still reads it. */
const earlierKey = "cadence-theme";

/** The same choice as in the user menu, with the third way: no choice, so the page follows the computer. */
export type Theme = "system" | "light" | "dark";
export function readTheme(): Theme {
  try { const saved = localStorage.getItem(themeKey) || localStorage.getItem(earlierKey); return saved === "dark" || saved === "light" ? saved : "system"; } catch { return "system"; }
}
const listeners = new Set<() => void>();
export function watchTheme(listener: () => void) {
  listeners.add(listener);
  // The user menu changes the class on <html>, and so do other tabs.
  const watch = new MutationObserver(listener);
  watch.observe(document.documentElement, { attributeFilter: ["class"] });
  window.addEventListener("storage", listener);
  return () => { listeners.delete(listener); watch.disconnect(); window.removeEventListener("storage", listener); };
}
export function chooseTheme(theme: Theme) {
  try { if (theme === "system") { localStorage.removeItem(themeKey); localStorage.removeItem(earlierKey); } else localStorage.setItem(themeKey, theme); } catch { /* Keep it for this visit. */ }
  document.documentElement.classList.toggle("dark", theme === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : theme === "dark");
  listeners.forEach(listener => listener());
}
