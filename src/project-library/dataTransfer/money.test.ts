import { describe, expect, it } from "vitest";
import {
  formatAmount,
  formatAmountForDisplay,
  MASKED_AMOUNT,
  maskAmount,
  parseAmount,
} from "./money";

describe("parseAmount", () => {
  it("台幣去掉千分位後轉整數", () => {
    expect(parseAmount("1,234")).toBe(1234);
  });

  it("美元換算成分", () => {
    expect(parseAmount("12.5", "USD")).toBe(1250);
  });

  it("小數位超過幣別允許時視為無效", () => {
    expect(parseAmount("10.5", "TWD")).toBeNull();
  });

  it("非數字、負數、空字串都無效", () => {
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("")).toBeNull();
  });
});

describe("formatAmount", () => {
  it("台幣不顯示小數", () => {
    expect(formatAmount(123456, "TWD")).toBe("$123,456");
  });

  it("美元由分換回元", () => {
    expect(formatAmount(1250, "USD")).toBe("US$12.50");
  });
});

describe("maskAmount / formatAmountForDisplay（S03 隱藏金額）", () => {
  it("隱藏時只留幣別符號，不含任何數字與正負號", () => {
    for (const amount of [0, 5, -5, 123456, -987654321, 1250]) {
      for (const currency of ["TWD", "USD", "JPY", "EUR"]) {
        const text = formatAmountForDisplay(amount, currency, true);
        expect(text).not.toMatch(/[0-9０-９]/);
        expect(text).not.toMatch(/[-−+]/);
        expect(text).toContain(MASKED_AMOUNT);
      }
    }
  });

  it("保留幣別符號", () => {
    expect(maskAmount("TWD")).toBe("$***");
    expect(maskAmount("USD")).toBe("US$***");
  });

  it("沒隱藏時與 formatAmount 相同；幣別省略時用台幣", () => {
    expect(formatAmountForDisplay(-123456, "TWD", false)).toBe(formatAmount(-123456, "TWD"));
    expect(formatAmountForDisplay(1250, undefined, false)).toBe(formatAmount(1250, "TWD"));
    expect(formatAmountForDisplay(1250, undefined, true)).toBe("$***");
  });
});
