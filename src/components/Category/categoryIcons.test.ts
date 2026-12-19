import { Tag, Utensils } from "lucide-react";
import { iconNames } from "lucide-react/dynamic";
import { describe, expect, it } from "vitest";
import {
  CATEGORY_ICONS,
  FALLBACK_CATEGORY_ICON,
  getCategoryIcon,
  isCategoryIconName,
} from "./categoryIcons";
import { SUGGESTED_ICON_NAMES } from "@/project-library/dataTransfer/categoryIconSuggestion";

/** F04 預設分類（defaultLedgerData.ts）用到的圖示；合併後預設分類不能顯示成預設圖示 */
const DEFAULT_DATA_ICONS = [
  "award",
  "banknote",
  "book",
  "book-open",
  "briefcase",
  "building-2",
  "bus",
  "car",
  "car-taxi-front",
  "clapperboard",
  "coffee",
  "coins",
  "cookie",
  "cup-soda",
  "dumbbell",
  "ellipsis",
  "fuel",
  "gamepad-2",
  "gift",
  "graduation-cap",
  "hand-coins",
  "heart-pulse",
  "house",
  "lightbulb",
  "piggy-bank",
  "pill",
  "plane",
  "receipt-text",
  "sandwich",
  "shapes",
  "shirt",
  "shopping-bag",
  "smartphone",
  "soup",
  "sparkles",
  "stethoscope",
  "train-front",
  "trending-up",
  "undo-2",
  "utensils",
  "wifi",
];

describe("分類圖示", () => {
  it("名稱都是 lucide 的 kebab-case 圖示名稱、不重複，且都對到元件", () => {
    const names = CATEGORY_ICONS.map((o) => o.name);
    expect(new Set(names).size).toBe(names.length);
    const lucideNames = new Set<string>(iconNames);
    for (const o of CATEGORY_ICONS) {
      expect(o.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(lucideNames.has(o.name), o.name).toBe(true);
      expect(o.icon).toBeTruthy();
      expect(o.label).not.toBe("");
    }
  });

  it("涵蓋預設分類用到的所有圖示", () => {
    for (const name of DEFAULT_DATA_ICONS) expect(isCategoryIconName(name), name).toBe(true);
  });

  it("涵蓋依名稱自動配圖示會用到的所有圖示", () => {
    for (const name of SUGGESTED_ICON_NAMES) expect(isCategoryIconName(name), name).toBe(true);
  });

  it("依名稱取元件，未知或空白時用預設圖示", () => {
    expect(getCategoryIcon("utensils")).toBe(Utensils);
    expect(getCategoryIcon("no-such-icon")).toBe(Tag);
    expect(getCategoryIcon(undefined)).toBe(Tag);
    expect(isCategoryIconName(FALLBACK_CATEGORY_ICON)).toBe(true);
    expect(isCategoryIconName("no-such-icon")).toBe(false);
  });
});
