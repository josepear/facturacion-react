type BadgeColors = { backgroundColor: string; color: string };

const LIGHT: Record<string, BadgeColors> = {
  teal:   { backgroundColor: "rgba(0,122,120,0.14)",  color: "#0a6967" },
  pink:   { backgroundColor: "rgba(236,30,99,0.12)",  color: "#b0174c" },
  amber:  { backgroundColor: "rgba(244,164,58,0.18)", color: "#8c4c00" },
  violet: { backgroundColor: "rgba(123,97,255,0.14)", color: "#5b44d1" },
  lime:   { backgroundColor: "rgba(120,185,47,0.18)", color: "#4c7b00" },
  blue:   { backgroundColor: "rgba(52,126,246,0.14)", color: "#1959c7" },
  coral:  { backgroundColor: "rgba(237,108,77,0.16)", color: "#a73f22" },
};

const DARK: Record<string, BadgeColors> = {
  teal:   { backgroundColor: "rgba(0,200,195,0.18)",   color: "#5ee4e0" },
  pink:   { backgroundColor: "rgba(244,100,150,0.16)", color: "#f589b0" },
  amber:  { backgroundColor: "rgba(255,190,70,0.20)",  color: "#fbbf4a" },
  violet: { backgroundColor: "rgba(160,140,255,0.18)", color: "#b8a8ff" },
  lime:   { backgroundColor: "rgba(150,220,70,0.18)",  color: "#a8e060" },
  blue:   { backgroundColor: "rgba(90,160,255,0.18)",  color: "#7db8ff" },
  coral:  { backgroundColor: "rgba(255,140,110,0.18)", color: "#ffaa90" },
};

const DEFAULT_KEY = "teal";

function isDark(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.classList.contains("dark");
}

export const PROFILE_BADGE_TEAL = LIGHT.teal;

export const PROFILE_BADGE_PALETTE = LIGHT;

/** Color de acento (texto del badge) para franjas / previews alineadas con legacy. */
export function getProfileAccentColor(colorKey?: string): string {
  const key = String(colorKey ?? "").trim().toLowerCase();
  const palette = isDark() ? DARK : LIGHT;
  return (palette[key] ?? palette[DEFAULT_KEY]).color;
}

export function getProfileBadgePalette(colorKey?: string): BadgeColors {
  const key = String(colorKey ?? "").trim().toLowerCase();
  const palette = isDark() ? DARK : LIGHT;
  return palette[key] ?? palette[DEFAULT_KEY];
}
