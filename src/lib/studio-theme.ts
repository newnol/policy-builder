export const studioThemes = [
  "system",
  "slate",
  "midnight",
  "graphite",
  "github-dark",
  "high-contrast",
  "custom",
] as const;
export type StudioTheme = (typeof studioThemes)[number];
export const themeStorageKey = "policy-builder.appearance";

export function parseTheme(raw: string | null | undefined): StudioTheme {
  return studioThemes.find((theme) => theme === raw) ?? "system";
}

export function applyTheme(theme: StudioTheme): void {
  const root = document.documentElement;
  if (theme === "system") delete root.dataset["theme"];
  else root.dataset["theme"] = theme;
}

// Static allowlist only. Set the attribute before CSS paints; blocked storage falls back to CSS.
export const themeBootstrap = `try{const t=localStorage.getItem(${JSON.stringify(themeStorageKey)});if(${JSON.stringify(studioThemes.filter((t) => t !== "system"))}.includes(t))document.documentElement.dataset["theme"]=t}catch{}`;
