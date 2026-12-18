import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  HideAmountsContext,
  HideAmountsProvider,
} from "@/project-library/contexts/HideAmountsProvider";
import {
  kindFlow,
  Money,
  MoneyFlowProvider,
  type MoneyFlow,
  type MoneyProps,
  type MoneyTone,
} from "./Money";

// vitest 只收 *.test.ts，這裡不用 JSX，改用 createElement
function render(props: MoneyProps, hidden: boolean) {
  return renderToStaticMarkup(
    createElement(
      HideAmountsContext.Provider,
      { value: { hidden, setHidden: () => {} } },
      createElement(Money, props),
    ),
  );
}

/** 去掉 HTML 標籤後的可見文字 */
const textOf = (html: string) => html.replace(/<[^>]*>/g, "");

const amounts = [0, 7, -7, 1234, -1234, 98765432, -98765432];
const currencies = ["TWD", "USD", "JPY"];
const tones: MoneyTone[] = ["plain", "signed", "expense", "income", "transfer"];
const flows: (MoneyFlow | undefined)[] = [undefined, "in", "out", "none"];

describe("Money（S03 隱藏金額）", () => {
  it("隱藏時不輸出任何數字、正負號，也不用紅字暗示負數", () => {
    for (const amount of amounts)
      for (const currency of currencies)
        for (const tone of tones)
          for (const flow of flows) {
            const html = render({ amount, currency, tone, flow }, true);
            // 連屬性都不能帶數字（例如 title、aria-label）
            expect(html).not.toMatch(/[0-9０-９]/);
            expect(textOf(html)).not.toMatch(/[-−+]/);
            expect(html).not.toContain("text-destructive");
            expect(textOf(html)).toContain("***");
          }
  });

  it("縮寫（L03 月曆）隱藏時也不露數字，沒隱藏時輸出縮寫", () => {
    for (const amount of amounts) {
      const html = render({ amount, compact: true, tone: "expense" }, true);
      expect(html).not.toMatch(/[0-9０-９]/);
      expect(textOf(html)).toBe("***");
    }
    expect(textOf(render({ amount: 123_456, compact: true }, false))).toBe("+12.3萬");
  });

  it("隱藏時保留幣別符號", () => {
    expect(textOf(render({ amount: -1234 }, true))).toBe("$***");
    expect(textOf(render({ amount: 1250, currency: "USD" }, true))).toBe("US$***");
  });

  it("沒隱藏時照常顯示金額、正負色，正數帶 +、負數帶 -、0 不帶", () => {
    expect(textOf(render({ amount: 1234 }, false))).toBe("+$1,234");
    expect(textOf(render({ amount: -1234 }, false))).toBe("-$1,234");
    expect(textOf(render({ amount: 0 }, false))).toBe("$0");
    expect(render({ amount: -1234, tone: "signed" }, false)).toContain("text-destructive");
    expect(render({ amount: 1234, tone: "signed" }, false)).not.toContain("text-destructive");
  });

  it("flow 決定正負號：out 反轉、none 不帶", () => {
    expect(textOf(render({ amount: 500, flow: "in" }, false))).toBe("+$500");
    expect(textOf(render({ amount: 500, flow: "out" }, false))).toBe("-$500");
    expect(textOf(render({ amount: -500, flow: "out" }, false))).toBe("+$500");
    expect(textOf(render({ amount: 500, flow: "none" }, false))).toBe("$500");
  });

  it("tone 的預設方向：expense 是 out、transfer 是 none、income 是 in；明確的 flow 優先", () => {
    expect(textOf(render({ amount: 500, tone: "expense" }, false))).toBe("-$500");
    expect(textOf(render({ amount: 500, tone: "transfer" }, false))).toBe("$500");
    expect(textOf(render({ amount: 500, tone: "income" }, false))).toBe("+$500");
    expect(textOf(render({ amount: 500, tone: "expense", flow: "in" }, false))).toBe("+$500");
  });

  it("MoneyFlowProvider 只影響沒指定 flow 的 plain 金額", () => {
    const inProvider = (flow: MoneyFlow, props: MoneyProps) =>
      textOf(
        renderToStaticMarkup(
          createElement(
            HideAmountsContext.Provider,
            { value: { hidden: false, setHidden: () => {} } },
            createElement(MoneyFlowProvider, { flow }, createElement(Money, props)),
          ),
        ),
      );
    expect(inProvider("out", { amount: 500 })).toBe("-$500");
    expect(inProvider("none", { amount: 500 })).toBe("$500");
    expect(inProvider("out", { amount: 500, flow: "in" })).toBe("+$500");
    expect(inProvider("out", { amount: 500, tone: "signed" })).toBe("+$500");
    expect(inProvider("out", { amount: 500, tone: "income" })).toBe("+$500");
  });

  it("kindFlow：支出 out、收入 in", () => {
    expect(kindFlow("expense")).toBe("out");
    expect(kindFlow("income")).toBe("in");
  });

  it("Provider 在靜態輸出（伺服器快照）時先遮蔽，避免首次載入閃出真實金額", () => {
    const html = renderToStaticMarkup(
      createElement(HideAmountsProvider, null, createElement(Money, { amount: 123456 })),
    );
    expect(html).not.toMatch(/[0-9]/);
    expect(textOf(html)).toBe("$***");
  });
});
