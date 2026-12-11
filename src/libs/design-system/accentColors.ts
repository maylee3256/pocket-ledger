// 強調色（主題色）預設色票。tokens.css 的 [data-accent] 區塊與這裡數值一一對應，
// accentColors.test.ts 會檢查兩邊一致，並驗證 WCAG 對比度。
// 用 hex 而不用 oklch，是為了讓對比度能用純函式計算。

/** 每種模式下的一組色：primary 是強調色本體，primaryForeground 是放在強調色上的文字 */
export type AccentTone = {
  primary: string;
  primaryForeground: string;
  /** focus 外框（globals.css 以 50% 透明度使用）；兩種模式都用中間色階，不列入對比度門檻 */
  ring: string;
};

export type AccentColor = {
  id: string;
  label: string;
  light: AccentTone;
  dark: AccentTone;
};

const WHITE = "#ffffff";
const NEAR_BLACK = "#0a0a0a"; // 與 .dark --background 相同

export const ACCENT_COLORS = [
  {
    id: "lagoon",
    label: "湖水青",
    light: { primary: "#0f766e", primaryForeground: WHITE, ring: "#14b8a6" },
    dark: { primary: "#2dd4bf", primaryForeground: NEAR_BLACK, ring: "#14b8a6" },
  },
  {
    id: "harbor",
    label: "港灣藍",
    light: { primary: "#1d4ed8", primaryForeground: WHITE, ring: "#3b82f6" },
    dark: { primary: "#60a5fa", primaryForeground: NEAR_BLACK, ring: "#3b82f6" },
  },
  {
    id: "grape",
    label: "葡萄紫",
    light: { primary: "#6d28d9", primaryForeground: WHITE, ring: "#8b5cf6" },
    dark: { primary: "#a78bfa", primaryForeground: NEAR_BLACK, ring: "#8b5cf6" },
  },
  {
    id: "berry",
    label: "莓果紅",
    light: { primary: "#be123c", primaryForeground: WHITE, ring: "#f43f5e" },
    dark: { primary: "#fb7185", primaryForeground: NEAR_BLACK, ring: "#f43f5e" },
  },
  {
    id: "amber",
    label: "琥珀橘",
    light: { primary: "#b45309", primaryForeground: WHITE, ring: "#f59e0b" },
    dark: { primary: "#fbbf24", primaryForeground: NEAR_BLACK, ring: "#f59e0b" },
  },
  {
    id: "moss",
    label: "苔蘚綠",
    light: { primary: "#15803d", primaryForeground: WHITE, ring: "#22c55e" },
    dark: { primary: "#4ade80", primaryForeground: NEAR_BLACK, ring: "#22c55e" },
  },
] as const satisfies readonly AccentColor[];

export type AccentColorId = (typeof ACCENT_COLORS)[number]["id"];

/** 沒選過時的預設；也是 tokens.css :root / .dark 的 --primary */
export const DEFAULT_ACCENT_COLOR: AccentColorId = "lagoon";

export function isAccentColorId(v: unknown): v is AccentColorId {
  return ACCENT_COLORS.some((c) => c.id === v);
}

/** 強調色會落在的頁面底色（--background、--card），用來驗證非文字元件對比度 */
export const SURFACES = {
  light: { background: WHITE, card: WHITE },
  dark: { background: NEAR_BLACK, card: "#171717" },
} as const;
