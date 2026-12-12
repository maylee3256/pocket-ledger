import { describe, expect, it } from "vitest";
import {
  AMOUNT_EXPRESSION_MAX_LENGTH,
  AMOUNT_MAX_INTEGER_DIGITS,
  allowsDecimal,
  amountEvaluationMessage,
  amountFromInput,
  amountToInput,
  applyAmountKey,
  displayAmountInput,
  evaluateAmountInput,
  hasAmountOperator,
  lastOperand,
  normalizeAmountInput,
  roundHalfUp,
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

  it("算式每段各自加千分位，運算子換成 + − × ÷", () => {
    expect(displayAmountInput("1200*3")).toBe("1,200 × 3");
    expect(displayAmountInput("10000/4-1.5+2")).toBe("10,000 ÷ 4 − 1.5 + 2");
    expect(displayAmountInput("1200+")).toBe("1,200 +");
  });
});

// ---- T02 鍵盤計算機 ----

describe("運算子按鍵", () => {
  it("lastOperand 取最後一個運算子之後的那段", () => {
    expect(lastOperand("120")).toBe("120");
    expect(lastOperand("120+35")).toBe("35");
    expect(lastOperand("120*")).toBe("");
    expect(lastOperand("1-2/3.5")).toBe("3.5");
  });

  it("數字規則只套用在最後一個運算元", () => {
    // 前導 0 只看最後一段
    expect(press("100+05")).toBe("100+5");
    // 第一段已有小數點，第二段仍可再按小數點
    expect(press("1.5+2.25", "USD")).toBe("1.5+2.25");
    expect(press("1.5+2.255", "USD")).toBe("1.5+2.25");
    // 運算子後直接按小數點補 0
    expect(press("3*.5", "USD")).toBe("3*0.5");
    // 整數位數上限是每段各自計算
    const max = "9".repeat(AMOUNT_MAX_INTEGER_DIGITS);
    expect(press(`${max}+${max}9`)).toBe(`${max}+${max}`);
  });

  it("空白時按運算子沒反應（不支援負數）", () => {
    expect(press("+")).toBe("");
    expect(press("-5")).toBe("5");
  });

  it("連按運算子視為改按最後一個", () => {
    expect(press("12+*")).toBe("12*");
    expect(press("12-/+")).toBe("12+");
  });

  it("小數點結尾時按運算子會拿掉小數點", () => {
    expect(press("12.+3", "USD")).toBe("12+3");
  });

  it("刪除可以刪掉運算子", () => {
    expect(press("12+3<<")).toBe("12");
  });

  it("算式長度有上限", () => {
    const long = press("1+".repeat(AMOUNT_EXPRESSION_MAX_LENGTH));
    expect(long).toHaveLength(AMOUNT_EXPRESSION_MAX_LENGTH);
    expect(press("9", "TWD", long)).toBe(long);
  });

  it("hasAmountOperator 判斷是否還是算式", () => {
    expect(hasAmountOperator("120")).toBe(false);
    expect(hasAmountOperator("3.5")).toBe(false);
    expect(hasAmountOperator("12+")).toBe(true);
    expect(hasAmountOperator("2*3")).toBe(true);
  });

  it("切換幣別時每段各自截掉不允許的小數", () => {
    expect(normalizeAmountInput("1.5+2.25*3", "TWD")).toBe("1+2*3");
    expect(normalizeAmountInput("1.555+2", "USD")).toBe("1.55+2");
  });
});

describe("evaluateAmountInput", () => {
  const amount = (input: string, currency = "TWD") => evaluateAmountInput(input, currency).amount;
  const error = (input: string, currency = "TWD") => evaluateAmountInput(input, currency).error;

  it("沒有運算子時與 amountFromInput 相同", () => {
    for (const [input, currency] of [
      ["120", "TWD"],
      ["12.34", "USD"],
      ["12.", "USD"],
      ["0.01", "USD"],
    ] as const) {
      expect(amount(input, currency)).toBe(amountFromInput(input, currency));
    }
  });

  it("加減乘除", () => {
    expect(amount("120+35")).toBe(155);
    expect(amount("500-120")).toBe(380);
    expect(amount("85*3")).toBe(255);
    expect(amount("900/3")).toBe(300);
    expect(amount("19.99*3", "USD")).toBe(5997);
    expect(amount("0.1+0.2", "USD")).toBe(30);
  });

  it("先乘除後加減，同級由左至右", () => {
    expect(amount("100+20*3")).toBe(160);
    expect(amount("100-20/4")).toBe(95);
    expect(amount("2*3+4*5")).toBe(26);
    expect(amount("100/5*2")).toBe(40);
    expect(amount("100-30-20")).toBe(50);
    expect(amount("10-2+3")).toBe(11);
  });

  it("除不盡時四捨五入到幣別最小單位（TWD 整數元、USD 分）", () => {
    // 33.33… → 33
    expect(amount("100/3")).toBe(33);
    // 66.66… → 67
    expect(amount("200/3")).toBe(67);
    // 3.333… USD → 3.33 → 333 分
    expect(amount("10/3", "USD")).toBe(333);
    // 6.666… USD → 6.67
    expect(amount("20/3", "USD")).toBe(667);
    // 剛好 .5 進位
    expect(amount("5/2")).toBe(3);
    expect(amount("1/2")).toBe(1);
    expect(amount("0.25/2", "USD")).toBe(13);
    // 1 ÷ 8 USD = 0.125 → 0.13
    expect(amount("1/8", "USD")).toBe(13);
  });

  it("中間過程不捨入，只在最後捨入一次", () => {
    expect(amount("10/3*3")).toBe(10);
    expect(amount("10/3*3", "USD")).toBe(1000);
    // 若每步都捨入會得到 33+33+33=99
    expect(amount("100/3+100/3+100/3")).toBe(100);
  });

  it("結尾的運算子或小數點忽略", () => {
    expect(amount("12+")).toBe(12);
    expect(amount("12.", "USD")).toBe(1200);
    expect(amount("12+3.", "USD")).toBe(1500);
  });

  it("除以 0 是錯誤", () => {
    expect(error("100/0")).toBe("divideByZero");
    expect(error("100/0.00", "USD")).toBe("divideByZero");
    expect(error("5+3/0*2")).toBe("divideByZero");
  });

  it("結果 ≤ 0（含捨入後為 0）是錯誤", () => {
    expect(error("5-5")).toBe("notPositive");
    expect(error("3-8")).toBe("notPositive");
    expect(error("0*100")).toBe("notPositive");
    expect(error("0")).toBe("notPositive");
    // 1 ÷ 3 = 0.33 TWD 捨入後是 0
    expect(error("1/3")).toBe("notPositive");
    expect(error("0.01/3", "USD")).toBe("notPositive");
    // 0.005 USD 剛好進位成 1 分
    expect(amount("0.01/2", "USD")).toBe(1);
  });

  it("超過安全整數是錯誤", () => {
    const max = "9".repeat(AMOUNT_MAX_INTEGER_DIGITS);
    expect(error(`${max}*${max}`)).toBe("tooLarge");
    expect(error(`${max}*1000`, "USD")).toBe("tooLarge");
    const ok = amount(`${max}+1`);
    expect(Number.isSafeInteger(ok)).toBe(true);
  });

  it("空白與小數位數超過幣別", () => {
    expect(error("")).toBe("empty");
    expect(error("+")).toBe("empty");
    expect(error("1.5+1")).toBe("invalid");
    expect(error("1.005*2", "USD")).toBe("invalid");
  });

  it("結果一定是正的安全整數", () => {
    for (const input of ["7/3", "1.1*1.1", "99.99/7", "1+2*3-4/5"]) {
      const value = amount(input, "USD");
      expect(Number.isSafeInteger(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    }
  });

  it("錯誤訊息", () => {
    expect(amountEvaluationMessage("divideByZero", "TWD")).toBe("不能除以 0");
    expect(amountEvaluationMessage("invalid", "TWD")).toBe("TWD 只能輸入整數");
    expect(amountEvaluationMessage("invalid", "USD")).toBe("USD 最多 2 位小數");
  });
});

describe("roundHalfUp", () => {
  it("小數部分 ≥ 0.5 進位，否則捨去", () => {
    expect(roundHalfUp(100n, 3n)).toBe(33n);
    expect(roundHalfUp(5n, 2n)).toBe(3n);
    expect(roundHalfUp(7n, 2n)).toBe(4n);
    expect(roundHalfUp(49n, 100n)).toBe(0n);
    expect(roundHalfUp(50n, 100n)).toBe(1n);
    expect(roundHalfUp(6n, 3n)).toBe(2n);
  });
});
