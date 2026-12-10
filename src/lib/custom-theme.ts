// Only these roles and six-digit sRGB colors can reach CSS. Never accept CSS text.
export const customRoles = [
  "primary",
  "key",
  "variable",
  "call",
  "operator",
  "string",
  "literal",
] as const;
export type CustomRole = (typeof customRoles)[number];
export type CustomColors = Record<CustomRole, string>;
export const customStorageKey = "policy-builder.appearance.custom.v1";
export const defaultCustomColors: Readonly<CustomColors> = {
  primary: "#79b8ff",
  key: "#79c0ff",
  variable: "#8be9fd",
  call: "#50fa7b",
  operator: "#ff79c6",
  string: "#f1fa8c",
  literal: "#ffb86c",
};
const isHex = (value: unknown): value is string =>
  typeof value === "string" && /^#[\da-f]{6}$/i.test(value) && value.length === 7;

function luminance(hex: string) {
  const channels = [1, 3, 5].map((start) => {
    const s = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

// The custom palette's brightest code surface is the selection; the normal editor,
// focus line, Library preview and text on primary buttons all use darker backgrounds.
const surfaceLuminance = luminance("#26394d");
export function readableCustomColor(value: unknown): value is string {
  return isHex(value) && (luminance(value) + 0.05) / (surfaceLuminance + 0.05) >= 4.5;
}

export function readCustomColors(raw: string | null): CustomColors {
  const colors = { ...defaultCustomColors };
  if (!raw || raw.length > 1024) return colors;
  try {
    const record: unknown = JSON.parse(raw);
    if (!record || typeof record !== "object") return colors;
    for (const role of customRoles) {
      const value: unknown = Reflect.get(record, role);
      if (readableCustomColor(value)) colors[role] = value.toLowerCase();
    }
  } catch {
    /* Ignore malformed or obsolete local preferences. */
  }
  return colors;
}

export function paintCustomColors(colors: Readonly<CustomColors>) {
  for (const role of customRoles) {
    const color = colors[role];
    document.documentElement.style.setProperty(
      `--studio-custom-${role}`,
      readableCustomColor(color) ? color : defaultCustomColors[role],
    );
  }
}
