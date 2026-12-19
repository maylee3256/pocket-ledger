import { describe, expect, it } from "vitest";
import type { Category } from "@/project-library/interface/ledger";
import { assignMissingCategoryIcons, suggestCategoryIcon } from "./categoryIconSuggestion";

const cat = (id: string, name: string, extra: Partial<Category> = {}): Category => ({
  id,
  name,
  kind: "expense",
  archived: false,
  sortOrder: 0,
  ...extra,
});

describe("suggestCategoryIcon", () => {
  it("較具體的關鍵字優先", () => {
    expect(suggestCategoryIcon("機車稅")).toBe("landmark");
    expect(suggestCategoryIcon("機車貸款")).toBe("hand-coins");
    expect(suggestCategoryIcon("機車")).toBe("motorbike");
    expect(suggestCategoryIcon("刷卡手續費")).toBe("receipt-text");
    expect(suggestCategoryIcon("電話費")).toBe("phone");
    expect(suggestCategoryIcon("早餐")).toBe("coffee");
  });

  it("英文不分大小寫；猜不到回傳 undefined", () => {
    expect(suggestCategoryIcon("Drawing")).toBe("brush");
    expect(suggestCategoryIcon("Goshare")).toBe("scooter");
    expect(suggestCategoryIcon("ㄅㄆㄇ")).toBeUndefined();
    expect(suggestCategoryIcon("  ")).toBeUndefined();
  });
});

describe("assignMissingCategoryIcons", () => {
  const needsIcon = (c: Category) => !c.icon || c.icon === "tag";

  it("只動需要圖示的分類；子分類猜不到沿用主分類（含這次才配到的）", () => {
    const categories = [
      cat("rent", "房租", { icon: "tag" }),
      cat("rent-x", "ㄅㄆㄇ", { parentId: "rent" }),
      cat("rent-water", "水費", { parentId: "rent" }),
      cat("food", "餐飲", { icon: "utensils" }),
      cat("food-x", "ㄅㄆㄇ", { parentId: "food" }),
      cat("odd", "ㄅㄆㄇ"),
    ];
    const changed = assignMissingCategoryIcons(categories, needsIcon, "circle-ellipsis");
    expect(Object.fromEntries(changed.map((c) => [c.id, c.icon]))).toEqual({
      rent: "building-2",
      "rent-x": "building-2",
      "rent-water": "droplet",
      "food-x": "utensils",
      odd: "circle-ellipsis",
    });
  });
});
