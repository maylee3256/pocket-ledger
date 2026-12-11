import { describe, expect, it } from "vitest";
import { formatAmount, parseAmount } from "./money";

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
