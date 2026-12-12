import { describe, expect, it } from "vitest";
import {
  AMOUNT_MAX_INTEGER_DIGITS,
  allowsDecimal,
  amountFromInput,
  amountToInput,
  applyAmountKey,
  displayAmountInput,
  normalizeAmountInput,
  type AmountInputKey,
} from "./amountInput";

/** 依序按鍵，回傳最後的輸入字串 */
function press(keys: string, currency = "TWD", start = ""): string {
  return [...keys].reduce(
    (input, k) => applyAmountKey(input, (k === "<" ? "backspace" : k) as AmountInputKey, currency),
    start,
  );
}

describe("applyAmountKey", () => {
  it("依序輸入數字", () => {
    expect(press("1205")).toBe("1205");
  });

  it("不留前導 0", () => {
    expect(press("0005")).toBe("5");
    expect(press("000")).toBe("0");
  });

  it("TWD、JPY 沒有小數，小數點按了沒反應", () => {
    expect(allowsDecimal("TWD")).toBe(false);
    expect(press("12.5")).toBe("125");
    expect(press("3.", "JPY")).toBe("3");
  });

  it("USD 最多兩位小數，只能有一個小數點", () => {
    expect(allowsDecimal("USD")).toBe(true);
    expect(press("3.505", "USD")).toBe("3.50");
    expect(press("3..5", "USD")).toBe("3.5");
  });

  it("直接按小數點補 0", () => {
    expect(press(".5", "USD")).toBe("0.5");
  });

  it("小數部分可以有 0", () => {
    expect(press("0.05", "USD")).toBe("0.05");
  });

  it("刪除最後一個字元、清除全部", () => {
    expect(press("123<")).toBe("12");
    expect(press("<")).toBe("");
    expect(press("3.5<<", "USD")).toBe("3");
    expect(applyAmountKey("123", "clear", "TWD")).toBe("");
  });

  it("整數部分有位數上限，換成最小單位後仍是安全整數", () => {
    const max = "9".repeat(AMOUNT_MAX_INTEGER_DIGITS);
    expect(press(`${max}9`)).toBe(max);
    const usd = press(`${max}.99`, "USD");
    expect(Number.isSafeInteger(amountFromInput(usd, "USD"))).toBe(true);
  });
});

describe("amountFromInput", () => {
  it("TWD 存元", () => {
    expect(amountFromInput("120", "TWD")).toBe(120);
  });

  it("USD 存分，不受浮點誤差影響", () => {
    expect(amountFromInput("0.1", "USD")).toBe(10);
    expect(amountFromInput("12.34", "USD")).toBe(1234);
    expect(amountFromInput("19.99", "USD")).toBe(1999);
  });

  it("結尾小數點視為整數", () => {
    expect(amountFromInput("12.", "USD")).toBe(1200);
  });

  it("空字串與 0 不是有效金額", () => {
    expect(amountFromInput("", "TWD")).toBeNull();
    expect(amountFromInput("0", "TWD")).toBeNull();
    expect(amountFromInput("0.00", "USD")).toBeNull();
  });

  it("小數位數超過幣別回 null", () => {
    expect(amountFromInput("1.5", "TWD")).toBeNull();
    expect(amountFromInput("1.005", "USD")).toBeNull();
  });

  it("結果一定是正整數", () => {
    for (const input of ["1", "9.99", "100000", "0.01"]) {
      const amount = amountFromInput(input, "USD");
      expect(Number.isInteger(amount)).toBe(true);
      expect(amount).toBeGreaterThan(0);
    }
  });
});

describe("amountToInput", () => {
  it("與 amountFromInput 互為反函式", () => {
    for (const [amount, currency] of [
      [120, "TWD"],
      [1250, "USD"],
      [1200, "USD"],
      [5, "USD"],
      [300, "JPY"],
    ] as const) {
      expect(amountFromInput(amountToInput(amount, currency), currency)).toBe(amount);
    }
  });

  it("不補多餘的 0", () => {
    expect(amountToInput(1250, "USD")).toBe("12.5");
    expect(amountToInput(1200, "USD")).toBe("12");
    expect(amountToInput(5, "USD")).toBe("0.05");
  });
});

describe("normalizeAmountInput", () => {
  it("換到沒有小數的幣別時截掉小數", () => {
    expect(normalizeAmountInput("3.50", "TWD")).toBe("3");
    expect(normalizeAmountInput("3.", "TWD")).toBe("3");
  });

  it("其他情況不變", () => {
    expect(normalizeAmountInput("3.5", "USD")).toBe("3.5");
    expect(normalizeAmountInput("120", "TWD")).toBe("120");
  });
});

describe("displayAmountInput", () => {
  it("整數部分加千分位，保留打到一半的小數", () => {
    expect(displayAmountInput("")).toBe("0");
    expect(displayAmountInput("1234567")).toBe("1,234,567");
    expect(displayAmountInput("1234.")).toBe("1,234.");
    expect(displayAmountInput("1234.5")).toBe("1,234.5");
  });
});
