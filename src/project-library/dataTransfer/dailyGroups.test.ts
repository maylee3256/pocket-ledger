import { describe, expect, it } from "vitest";
import { createMemorySource } from "../fetcher/memorySource";
import type { Account, Category, Transaction } from "../interface/ledger";
import {
  addMonths,
  buildMonthlyLedger,
  describeTransaction,
  formatDayHeading,
  formatMonthHeading,
  groupTransactionsByDay,
  isValidMonthKey,
  monthOf,
  monthRange,
} from "./dailyGroups";
import { filterAndSortTransactions } from "./transactionQuery";

function account(id: string, currency = "TWD"): Account {
  return { id, name: id, type: "bank", currency, initialBalance: 0, archived: false, sortOrder: 0 };
}

let seq = 0;
function tx(
  fields: Pick<Transaction, "type" | "amount" | "date"> & Partial<Transaction>,
): Transaction {
  seq += 1;
  return { id: `t${seq}`, accountId: "cash", createdAt: seq, updatedAt: seq, ...fields };
}

describe("monthRange", () => {
  it("期間是當月 1 日到最後一天", () => {
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange("2026-04")).toEqual({ from: "2026-04-01", to: "2026-04-30" });
    expect(monthRange("2027-01")).toEqual({ from: "2027-01-01", to: "2027-01-31" });
  });

  it("二月處理平年與閏年", () => {
    expect(monthRange("2026-02").to).toBe("2026-02-28");
    expect(monthRange("2028-02").to).toBe("2028-02-29");
  });
});

describe("addMonths", () => {
  it("一般月份加減", () => {
    expect(addMonths("2026-05", 1)).toBe("2026-06");
    expect(addMonths("2026-05", -1)).toBe("2026-04");
    expect(addMonths("2026-05", 0)).toBe("2026-05");
  });

  it("跨年：12 月 → 隔年 1 月，1 月 → 前一年 12 月", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2026-11", 14)).toBe("2028-01");
  });

  it("不受月底天數影響（不會從 1/31 跳到 3 月）", () => {
    expect(addMonths("2026-01", 1)).toBe("2026-02");
    expect(addMonths("2026-03", -1)).toBe("2026-02");
  });
});

describe("isValidMonthKey / monthOf", () => {
  it("只接受 YYYY-MM 且月份存在", () => {
    expect(isValidMonthKey("2026-12")).toBe(true);
    expect(isValidMonthKey("2026-13")).toBe(false);
    expect(isValidMonthKey("2026-1")).toBe(false);
  });

  it("日期取月份", () => {
    expect(monthOf("2026-12-31")).toBe("2026-12");
  });
});

describe("月份期間套用到查詢（月初、月底、跨年）", () => {
  const all = [
    tx({ type: "expense", amount: 1, date: "2026-11-30" }),
    tx({ type: "expense", amount: 2, date: "2026-12-01" }),
    tx({ type: "expense", amount: 3, date: "2026-12-31" }),
    tx({ type: "expense", amount: 4, date: "2027-01-01" }),
    tx({ type: "expense", amount: 5, date: "2027-01-31" }),
    tx({ type: "expense", amount: 6, date: "2027-02-01" }),
  ];

  it("12 月包含 12/1 與 12/31，不含 11/30 與 1/1", () => {
    const dec = filterAndSortTransactions(all, monthRange("2026-12"));
    expect(dec.map((t) => t.date)).toEqual(["2026-12-31", "2026-12-01"]);
  });

  it("從 12 月切到下個月是隔年 1 月，只含 1/1 到 1/31", () => {
    const jan = filterAndSortTransactions(all, monthRange(addMonths("2026-12", 1)));
    expect(jan.map((t) => t.date)).toEqual(["2027-01-31", "2027-01-01"]);
  });

  it("記憶體資料來源的 listTransactions 結果相同", async () => {
    const source = createMemorySource();
    for (const t of all) await source.saveTransaction(t);
    const jan = await source.listTransactions(monthRange("2027-01"));
    expect(jan.map((t) => t.amount)).toEqual([5, 4]);
  });
});

describe("groupTransactionsByDay", () => {
  it("依日期分組，保留輸入順序", () => {
    const a = tx({ type: "expense", amount: 100, date: "2026-12-05" });
    const b = tx({ type: "expense", amount: 50, date: "2026-12-05" });
    const c = tx({ type: "income", amount: 300, date: "2026-12-01" });
    const groups = groupTransactionsByDay([b, a, c]);
    expect(groups.map((g) => g.date)).toEqual(["2026-12-05", "2026-12-01"]);
    expect(groups[0].transactions).toEqual([b, a]);
  });

  it("當日小計分開支出與收入，轉帳不計入", () => {
    const groups = groupTransactionsByDay([
      tx({ type: "expense", amount: 120, date: "2026-12-05" }),
      tx({ type: "income", amount: 1000, date: "2026-12-05" }),
      tx({ type: "transfer", amount: 5000, toAccountId: "bank", date: "2026-12-05" }),
    ]);
    expect(groups[0].subtotal).toEqual({ income: 1000, expense: 120, net: 880 });
    expect(groups[0].transactions).toHaveLength(3);
  });

  it("只有轉帳的日子：仍列出，小計為 0", () => {
    const groups = groupTransactionsByDay([
      tx({ type: "transfer", amount: 5000, toAccountId: "bank", date: "2026-12-06" }),
    ]);
    expect(groups[0].subtotal).toEqual({ income: 0, expense: 0, net: 0 });
  });

  it("未排序的輸入同一天仍併成一組", () => {
    const groups = groupTransactionsByDay([
      tx({ type: "expense", amount: 1, date: "2026-12-05" }),
      tx({ type: "expense", amount: 2, date: "2026-12-01" }),
      tx({ type: "expense", amount: 3, date: "2026-12-05" }),
    ]);
    expect(groups.map((g) => [g.date, g.subtotal.expense])).toEqual([
      ["2026-12-05", 4],
      ["2026-12-01", 2],
    ]);
  });

  it("空陣列回空陣列", () => {
    expect(groupTransactionsByDay([])).toEqual([]);
  });
});

describe("buildMonthlyLedger", () => {
  const accounts = [account("cash"), account("bank"), account("usd", "USD")];

  it("月總計 = 各日小計加總，轉帳不計入", () => {
    const txs = [
      tx({ type: "expense", amount: 80, date: "2026-12-31" }),
      tx({ type: "transfer", amount: 20000, toAccountId: "bank", date: "2026-12-31" }),
      tx({ type: "income", amount: 50000, accountId: "bank", date: "2026-12-10" }),
      tx({ type: "expense", amount: 300, accountId: "bank", date: "2026-12-01" }),
    ];
    const ledger = buildMonthlyLedger(txs, accounts, "TWD");
    expect(ledger.summary).toEqual({ income: 50000, expense: 380, net: 49620 });
    const fromGroups = ledger.groups.reduce(
      (s, g) => ({ income: s.income + g.subtotal.income, expense: s.expense + g.subtotal.expense }),
      { income: 0, expense: 0 },
    );
    expect(fromGroups).toEqual({ income: 50000, expense: 380 });
    expect(ledger.count).toBe(4);
    expect(ledger.missingRateCount).toBe(0);
  });

  it("T13：外幣收支用交易上存的 baseAmount 換算成主幣別計入；外幣轉帳不計入", () => {
    const txs = [
      tx({
        type: "expense",
        amount: 1050,
        accountId: "usd",
        rate: "31.5",
        baseAmount: 331,
        date: "2026-12-05",
      }),
      tx({
        type: "income",
        amount: 10000,
        accountId: "usd",
        rate: "32",
        baseAmount: 3200,
        date: "2026-12-05",
      }),
      tx({ type: "expense", amount: 100, date: "2026-12-05" }),
      tx({
        type: "transfer",
        amount: 500,
        accountId: "usd",
        toAccountId: "cash",
        toAmount: 160,
        date: "2026-12-05",
      }),
    ];
    const ledger = buildMonthlyLedger(txs, accounts, "TWD");
    expect(ledger.groups[0].subtotal).toEqual({ income: 3200, expense: 431, net: 2769 });
    expect(ledger.summary).toEqual({ income: 3200, expense: 431, net: 2769 });
    expect(ledger.missingRateCount).toBe(0);
  });

  it("缺匯率的舊外幣交易與帳戶找不到的交易照常列出，但不計入小計與月總計", () => {
    const txs = [
      tx({ type: "expense", amount: 1500, accountId: "usd", date: "2026-12-05" }),
      tx({ type: "expense", amount: 100, date: "2026-12-05" }),
      tx({ type: "expense", amount: 9, accountId: "missing", date: "2026-12-04" }),
    ];
    const ledger = buildMonthlyLedger(txs, accounts, "TWD");
    expect(ledger.groups[0].transactions).toHaveLength(2);
    expect(ledger.groups[0].subtotal.expense).toBe(100);
    expect(ledger.summary.expense).toBe(100);
    expect(ledger.missingRateCount).toBe(2);
  });

  it("沒有交易時總計為 0", () => {
    const ledger = buildMonthlyLedger([], accounts, "TWD");
    expect(ledger).toEqual({
      groups: [],
      summary: { income: 0, expense: 0, net: 0 },
      count: 0,
      missingRateCount: 0,
    });
  });
});

describe("describeTransaction：T13 換算金額", () => {
  const accountsById = new Map(
    [account("cash"), account("usd", "USD"), account("jpy", "JPY")].map((a) => [a.id, a]),
  );
  const none = new Map<string, Category>();

  it("外幣收支附上換算的主幣別；缺匯率標示；主幣別沒有", () => {
    const fx = tx({
      type: "expense",
      amount: 1050,
      accountId: "usd",
      baseAmount: 331,
      date: "2026-12-01",
    });
    expect(describeTransaction(fx, accountsById, none, none, "TWD").secondary).toEqual({
      amount: 331,
      currency: "TWD",
      approx: true,
    });
    const legacy = tx({ type: "expense", amount: 1000, accountId: "jpy", date: "2026-12-01" });
    expect(describeTransaction(legacy, accountsById, none, none, "TWD").missingRate).toBe(true);
    const local = tx({ type: "expense", amount: 100, date: "2026-12-01" });
    const d = describeTransaction(local, accountsById, none, none, "TWD");
    expect(d.secondary).toBeUndefined();
    expect(d.missingRate).toBe(false);
  });

  it("跨幣別轉帳附上轉入金額；同幣別轉帳沒有", () => {
    const cross = tx({
      type: "transfer",
      amount: 3150,
      toAccountId: "usd",
      toAmount: 10000,
      date: "2026-12-01",
    });
    expect(describeTransaction(cross, accountsById, none, none, "TWD").secondary).toEqual({
      amount: 10000,
      currency: "USD",
      approx: false,
    });
    const same = tx({ type: "transfer", amount: 5, toAccountId: "cash", date: "2026-12-01" });
    expect(describeTransaction(same, accountsById, none, none, "TWD").secondary).toBeUndefined();
  });
});

describe("formatDayHeading / formatMonthHeading", () => {
  it("日期含星期", () => {
    expect(formatDayHeading("2026-12-12")).toBe("12月12日 週六");
    expect(formatDayHeading("2027-01-03")).toBe("1月3日 週日");
    expect(formatDayHeading("2027-01-03", { showYear: true })).toBe("2027年1月3日 週日");
  });

  it("月份標題", () => {
    expect(formatMonthHeading("2027-01")).toBe("2027年1月");
  });
});

describe("describeTransaction", () => {
  const accounts = new Map([
    ["cash", { ...account("cash"), name: "現金" }],
    ["bank", { ...account("bank"), name: "銀行" }],
  ]);
  const cat = (fields: Partial<Category> & Pick<Category, "id" | "name">): Category => ({
    kind: "expense",
    archived: false,
    sortOrder: 0,
    ...fields,
  });
  const categories = new Map<string, Category>([
    ["food", cat({ id: "food", name: "餐飲", icon: "utensils" })],
    ["breakfast", cat({ id: "breakfast", name: "早餐", parentId: "food" })],
    ["coffee", cat({ id: "coffee", name: "咖啡", parentId: "food", icon: "coffee" })],
  ]);

  it("子分類顯示子分類名稱，完整路徑為「主 › 子」，沒圖示用主分類的", () => {
    const d = describeTransaction(
      tx({ type: "expense", amount: 1, date: "2026-12-01", categoryId: "breakfast" }),
      accounts,
      categories,
      new Map(),
    );
    expect(d).toMatchObject({
      title: "早餐",
      fullTitle: "餐飲 › 早餐",
      icon: "utensils",
      accountLabel: "現金",
      currency: "TWD",
    });
  });

  it("子分類有自己的圖示時用自己的", () => {
    const d = describeTransaction(
      tx({ type: "expense", amount: 1, date: "2026-12-01", categoryId: "coffee" }),
      accounts,
      categories,
      new Map(),
    );
    expect(d.icon).toBe("coffee");
  });

  it("轉帳顯示「A → B」", () => {
    const d = describeTransaction(
      tx({ type: "transfer", amount: 1, date: "2026-12-01", toAccountId: "bank" }),
      accounts,
      categories,
      new Map(),
    );
    expect(d).toMatchObject({ title: "轉帳", accountLabel: "現金 → 銀行" });
  });

  it("分類或帳戶找不到時不壞掉", () => {
    const d = describeTransaction(
      tx({ type: "expense", amount: 1, date: "2026-12-01", accountId: "x", categoryId: "y" }),
      accounts,
      categories,
      new Map(),
    );
    expect(d).toMatchObject({ title: "未分類", accountLabel: "（帳戶已刪除）" });
    expect(d.currency).toBeUndefined();
  });
});
