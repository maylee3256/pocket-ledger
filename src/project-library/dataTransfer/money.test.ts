import { describe, expect, it } from "vitest";
import {
  formatAmount,
  formatAmountForDisplay,
  formatCompactAmount,
  formatCompactAmountForDisplay,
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

describe("formatCompactAmount（L03 月曆縮寫）", () => {
  it("未滿 10 萬照常加千分位、不帶幣別符號", () => {
    expect(formatCompactAmount(0)).toBe("0");
    expect(formatCompactAmount(85)).toBe("85");
    expect(formatCompactAmount(10_349)).toBe("10,349");
    expect(formatCompactAmount(99_999)).toBe("99,999");
  });

  it("10 萬起用萬，一位小數四捨五入並去掉 .0", () => {
    expect(formatCompactAmount(100_000)).toBe("10萬");
    expect(formatCompactAmount(123_456)).toBe("12.3萬");
    expect(formatCompactAmount(150_000)).toBe("15萬");
    expect(formatCompactAmount(199_499)).toBe("19.9萬");
    expect(formatCompactAmount(199_950)).toBe("20萬");
    expect(formatCompactAmount(999_499)).toBe("99.9萬");
    expect(formatCompactAmount(999_500)).toBe("100萬");
    expect(formatCompactAmount(1_234_567)).toBe("123萬");
    expect(formatCompactAmount(12_345_678)).toBe("1,235萬");
  });

  it("接近 1 億時進位成億，1 億起用億", () => {
    expect(formatCompactAmount(99_996_000)).toBe("1億");
    expect(formatCompactAmount(123_000_000)).toBe("1.2億");
    expect(formatCompactAmount(98_765_432_100)).toBe("988億");
  });

  it("有小數位的幣別先換成整數主單位；負數帶負號", () => {
    expect(formatCompactAmount(123_456, "USD")).toBe("1,235");
    expect(formatCompactAmount(1_234_550, "USD")).toBe("12,346");
    expect(formatCompactAmount(-123_456)).toBe("-12.3萬");
  });

  it("最長不超過 6 個字（390 寬月曆一格放得下）", () => {
    for (let n = 1; n < 1e11; n = Math.round(n * 1.37 + 1))
      expect(formatCompactAmount(n).length).toBeLessThanOrEqual(6);
  });

  it("隱藏金額時只輸出 ***", () => {
    expect(formatCompactAmountForDisplay(12_345, "TWD", true)).toBe(MASKED_AMOUNT);
    expect(formatCompactAmountForDisplay(123_456, "TWD", false)).toBe("12.3萬");
  });
});
