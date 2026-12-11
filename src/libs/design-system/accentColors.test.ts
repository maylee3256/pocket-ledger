import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { WCAG_AA, contrastRatio } from "../shared-library/contrast";
import { ACCENT_COLORS, DEFAULT_ACCENT_COLOR, SURFACES, isAccentColorId } from "./accentColors";

const css = readFileSync(fileURLToPath(new URL("./tokens.css", import.meta.url)), "utf8");

/** 取出某個選擇器區塊裡的 CSS 變數；選擇器必須完全相同 */
function readBlock(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m) throw new Error(`tokens.css 找不到 ${selector}`);
  const vars: Record<string, string> = {};
  for (const [, name, value] of m[1].matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    vars[name] = value.trim().toLowerCase();
  }
  return vars;
}

/** 無彩度 oklch(L 0 0) 轉 hex：a = b = 0 時線性 RGB 三通道都等於 L³ */
function achromaticOklchToHex(value: string): string {
  const m = /^oklch\(([\d.]+) 0 0\)$/.exec(value);
  if (!m) throw new Error(`只支援無彩度 oklch：${value}`);
  const lin = Number(m[1]) ** 3;
  const srgb = lin <= 0.0031308 ? lin * 12.92 : 1.055 * lin ** (1 / 2.4) - 0.055;
  const byte = Math.round(Math.min(1, srgb) * 255);
  return `#${byte.toString(16).padStart(2, "0").repeat(3)}`;
}

const MODES = ["light", "dark"] as const;

describe("強調色色票", () => {
  it("id 不重複、預設值在清單內", () => {
    const ids = ACCENT_COLORS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(isAccentColorId(DEFAULT_ACCENT_COLOR)).toBe(true);
    expect(isAccentColorId("not-a-color")).toBe(false);
    expect(isAccentColorId(null)).toBe(false);
  });

  describe.each(ACCENT_COLORS)("$label（$id）", (accent) => {
    it.each(MODES)("%s：強調色上的文字 ≥ 4.5:1", (mode) => {
      const t = accent[mode];
      expect(contrastRatio(t.primary, t.primaryForeground)).toBeGreaterThanOrEqual(WCAG_AA.text);
    });

    it.each(MODES)("%s：強調色對頁面底色與卡片 ≥ 3:1（非文字元件）", (mode) => {
      const t = accent[mode];
      const s = SURFACES[mode];
      expect(contrastRatio(t.primary, s.background)).toBeGreaterThanOrEqual(WCAG_AA.nonText);
      expect(contrastRatio(t.primary, s.card)).toBeGreaterThanOrEqual(WCAG_AA.nonText);
    });

    it("tokens.css 與 accentColors.ts 數值一致", () => {
      for (const [mode, selector] of [
        ["light", `:root[data-accent="${accent.id}"]`],
        ["dark", `:root.dark[data-accent="${accent.id}"]`],
      ] as const) {
        const t = accent[mode];
        expect(readBlock(selector)).toEqual({
          primary: t.primary,
          "primary-foreground": t.primaryForeground,
          ring: t.ring,
        });
      }
    });
  });
});

describe("tokens.css 基底與 accentColors.ts 一致", () => {
  const def = ACCENT_COLORS.find((c) => c.id === DEFAULT_ACCENT_COLOR)!;

  it.each([
    ["light", ":root"],
    ["dark", ".dark"],
  ] as const)("%s（%s）的 --primary 等於預設強調色、底色等於 SURFACES", (mode, selector) => {
    const vars = readBlock(selector);
    expect(vars.primary).toBe(def[mode].primary);
    expect(vars["primary-foreground"]).toBe(def[mode].primaryForeground);
    expect(vars.ring).toBe(def[mode].ring);
    expect(achromaticOklchToHex(vars.background)).toBe(SURFACES[mode].background);
    expect(achromaticOklchToHex(vars.card)).toBe(SURFACES[mode].card);
  });

  it("每個 data-accent 區塊都有對應色票（沒有多餘的 CSS）", () => {
    const inCss = new Set([...css.matchAll(/data-accent="([\w-]+)"/g)].map((m) => m[1]));
    expect([...inCss].sort()).toEqual(ACCENT_COLORS.map((c) => c.id).sort());
  });
});
