import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import {
  categoryColor,
  DEBT_OPEN_COLOR,
  DEBT_SETTLE_COLOR,
  INCOME_COLOR,
  readableOn,
  transactionColor,
} from "./categoryColors";

const category = (over: Partial<Category>): Category => ({
  id: "c",
  name: "c",
  kind: "expense",
  archived: false,
  sortOrder: 0,
  ...over,
});

describe("categoryColor", () => {
  it("自己選的色優先，子分類沒選時跟主分類", () => {
    const parent = category({ id: "p", color: "#112233" });
    expect(categoryColor(category({ parentId: "p" }), parent)).toBe("#112233");
    expect(categoryColor(category({ color: "#445566" }), parent)).toBe("#445566");
  });

  it("收入預設土黃；支出主分類的預設色跟排序無關", () => {
    expect(categoryColor(category({ kind: "income" }))).toBe(INCOME_COLOR);
    expect(categoryColor(category({ sortOrder: 0 }))).toBe(
      categoryColor(category({ sortOrder: 9 })),
    );
  });
});

describe("transactionColor 借還款", () => {
  const accounts = new Map<string, Account>(
    (["cash", "debt"] as const).map((type) => [
      type,
      {
        id: type,
        name: type,
        type,
        currency: "TWD",
        initialBalance: 0,
        archived: false,
        sortOrder: 0,
      },
    ]),
  );
  const transfer = (from: string, to: string, note?: string): Transaction => ({
    id: "t",
    type: "transfer",
    amount: 1,
    accountId: from,
    toAccountId: to,
    date: "2026-01-01",
    note,
    createdAt: 0,
    updatedAt: 0,
  });
  const color = (tx: Transaction) => transactionColor(tx, accounts, new Map());

  it("借出、借入淺紅；收款、還款淺藍；備註有匯率說明也認得", () => {
    expect(color(transfer("cash", "debt", "借出・午餐"))).toBe(DEBT_OPEN_COLOR);
    expect(color(transfer("debt", "cash", "借入"))).toBe(DEBT_OPEN_COLOR);
    expect(color(transfer("debt", "cash", "收款"))).toBe(DEBT_SETTLE_COLOR);
    expect(color(transfer("cash", "debt", "₩7,400 × 0.02・還款"))).toBe(DEBT_SETTLE_COLOR);
  });

  it("沒有動作名稱時依方向；一般轉帳不上色", () => {
    expect(color(transfer("cash", "debt"))).toBe(DEBT_OPEN_COLOR);
    expect(color(transfer("debt", "cash"))).toBe(DEBT_SETTLE_COLOR);
    expect(color(transfer("cash", "cash"))).toBeUndefined();
  });
});

describe("readableOn", () => {
  it("淺底用黑字、深底用白字", () => {
    expect(readableOn(DEBT_OPEN_COLOR)).toBe("#0a0a0a");
    expect(readableOn("#0f766e")).toBe("#ffffff");
  });
});
