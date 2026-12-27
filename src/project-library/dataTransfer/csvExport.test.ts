import { describe, expect, it } from "vitest";
import type { Account, Category, LedgerBackup, Transaction } from "../interface/ledger";
import { parseCsv, UTF8_BOM } from "./csv";
import {
  buildTransactionsCsv,
  formatMinorAmount,
  TRANSACTION_CSV_COLUMNS,
  transactionsCsvFileName,
} from "./csvExport";
import v1Fixture from "./fixtures/ledgerBackup.v1.json";
import { parseAmount } from "./money";

const fixture = v1Fixture as unknown as LedgerBackup;

function tx(overrides: Partial<Transaction> & Pick<Transaction, "id">): Transaction {
  return {
    type: "expense",
    amount: 100,
    accountId: "cash",
    date: "2026-12-01",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const accounts: Account[] = [
  ...fixture.accounts,
  {
    id: "jpy",
    name: "日圓, 現金",
    type: "cash",
    currency: "JPY",
    initialBalance: 0,
    archived: true,
    sortOrder: 5,
  },
];
const categories: Category[] = fixture.categories;

const NOTES = [
  "逗號, 分隔",
  '他說 "好吃"',
  "第一行\n第二行",
  "Windows\r\n換行",
  "emoji 🍜🧋👨‍👩‍👧",
  "",
  " 前後空白 ",
  '綜合, "全部"\n🎉',
];

const transactions: Transaction[] = [
  ...fixture.transactions,
  ...NOTES.map((note, i) =>
    tx({
      id: `n${i}`,
      amount: 1001 + i * 37,
      accountId: i % 3 === 0 ? "usd" : i % 3 === 1 ? "jpy" : "cash",
      categoryId: i % 2 === 0 ? "lunch" : "salary",
      type: i % 2 === 0 ? "expense" : "income",
      date: `2026-11-${String(10 + i).padStart(2, "0")}`,
      note: note || undefined,
    }),
  ),
  tx({ id: "tr", type: "transfer", amount: 5, accountId: "usd", toAccountId: "cash" }),
  tx({ id: "ghost", amount: 7, accountId: "deleted-account", categoryId: "deleted-category" }),
];

function exportAndParse(txs = transactions) {
  const csv = buildTransactionsCsv({
    transactions: txs,
    accounts,
    categories,
    defaultCurrency: "TWD",
  });
  const [header, ...rows] = parseCsv(csv);
  const records = rows.map((row) => Object.fromEntries(header.map((h, i) => [h, row[i]])));
  return { csv, header, records };
}

function sumByCurrency(entries: { currency: string; amount: number }[]) {
  const sums: Record<string, number> = {};
  for (const { currency, amount } of entries) sums[currency] = (sums[currency] ?? 0) + amount;
  return sums;
}

describe("formatMinorAmount", () => {
  it.each([
    [1250, "USD", "12.50"],
    [5, "USD", "0.05"],
    [100, "USD", "1.00"],
    [150, "TWD", "150"],
    [1234567, "TWD", "1234567"],
    [980, "JPY", "980"],
    [-1250, "USD", "-12.50"],
  ])("%d %s → %s", (amount, currency, expected) => {
    expect(formatMinorAmount(amount, currency)).toBe(expected);
  });
});

describe("buildTransactionsCsv", () => {
  it("UTF-8 BOM 開頭、CRLF 換行，欄位依定義清單", () => {
    const { csv, header } = exportAndParse();
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv.split("\r\n")[0]).toBe(
      `${UTF8_BOM}日期,時間,類型,金額,幣別,帳戶,轉入帳戶,主分類,子分類,備註,轉入金額,匯率,主幣別金額,標籤,原幣別,原幣金額,海外手續費`,
    );
    expect(header).toEqual(TRANSACTION_CSV_COLUMNS.map((c) => c.header));
  });

  // D03 完成條件：筆數與金額一致
  it("筆數等於交易數，各幣別金額加總等於原交易加總", () => {
    const { records } = exportAndParse();
    expect(records).toHaveLength(transactions.length);

    const fromCsv = sumByCurrency(
      records.map((r) => ({ currency: r["幣別"], amount: parseAmount(r["金額"], r["幣別"])! })),
    );
    const currencyOf = (t: Transaction) =>
      accounts.find((a) => a.id === t.accountId)?.currency ?? "TWD";
    const fromLedger = sumByCurrency(
      transactions.map((t) => ({ currency: currencyOf(t), amount: t.amount })),
    );
    expect(fromCsv).toEqual(fromLedger);
    expect(Object.keys(fromCsv).sort()).toEqual(["JPY", "TWD", "USD"]);
  });

  it("含逗號、引號、換行、emoji 的備註原樣保留", () => {
    const { records } = exportAndParse();
    const notes = NOTES.map(
      (_, i) => records.find((r) => r["日期"] === `2026-11-${10 + i}`)?.["備註"],
    );
    expect(notes).toEqual(NOTES);
    expect(records.some((r) => r["帳戶"] === "日圓, 現金")).toBe(true);
  });

  it("類型、帳戶、分類換成名稱；轉帳填轉入帳戶、沒有分類", () => {
    const { records } = exportAndParse([
      tx({ id: "a", categoryId: "lunch", note: "便當" }),
      tx({ id: "b", type: "income", categoryId: "salary", date: "2026-12-02" }),
      tx({
        id: "c",
        type: "transfer",
        accountId: "usd",
        toAccountId: "cash",
        amount: 1250,
        date: "2026-12-03",
      }),
    ]);
    expect(records).toEqual([
      {
        日期: "2026-12-01",
        時間: "",
        類型: "支出",
        金額: "100",
        幣別: "TWD",
        帳戶: "現金",
        轉入帳戶: "",
        主分類: "飲食",
        子分類: "午餐",
        備註: "便當",
        轉入金額: "",
        匯率: "",
        主幣別金額: "100",
        標籤: "",
        原幣別: "",
        原幣金額: "",
        海外手續費: "",
      },
      {
        日期: "2026-12-02",
        時間: "",
        類型: "收入",
        金額: "100",
        幣別: "TWD",
        帳戶: "現金",
        轉入帳戶: "",
        主分類: "薪水",
        子分類: "",
        備註: "",
        轉入金額: "",
        匯率: "",
        主幣別金額: "100",
        標籤: "",
        原幣別: "",
        原幣金額: "",
        海外手續費: "",
      },
      {
        日期: "2026-12-03",
        時間: "",
        類型: "轉帳",
        金額: "12.50",
        幣別: "USD",
        帳戶: "美元帳戶",
        轉入帳戶: "現金",
        主分類: "",
        子分類: "",
        備註: "",
        轉入金額: "",
        匯率: "",
        主幣別金額: "",
        標籤: "",
        原幣別: "",
        原幣金額: "",
        海外手續費: "",
      },
    ]);
  });

  it("T13：外幣收支有匯率與主幣別金額；跨幣別轉帳有轉入金額；缺匯率留空", () => {
    const { records } = exportAndParse([
      tx({ id: "fx", accountId: "usd", amount: 1050, rate: "31.5", baseAmount: 331 }),
      tx({ id: "old", accountId: "usd", amount: 999, date: "2026-12-02" }),
      tx({
        id: "tr",
        type: "transfer",
        accountId: "cash",
        toAccountId: "usd",
        amount: 3150,
        toAmount: 10000,
        date: "2026-12-03",
      }),
    ]);
    expect(records.map((r) => [r["匯率"], r["主幣別金額"], r["轉入金額"]])).toEqual([
      ["31.5", "331", ""],
      ["", "", ""],
      ["", "", "100.00"],
    ]);
  });

  it("找不到的帳戶、分類留 id，幣別用預設", () => {
    const { records } = exportAndParse([
      tx({ id: "g", accountId: "gone", categoryId: "gone-cat", amount: 7 }),
    ]);
    expect(records[0]).toMatchObject({ 帳戶: "gone", 幣別: "TWD", 金額: "7", 主分類: "gone-cat" });
  });

  it("依日期由舊到新，同日依建立時間", () => {
    const { records } = exportAndParse([
      tx({ id: "late", date: "2026-12-02", createdAt: 5, note: "3" }),
      tx({ id: "early-b", date: "2026-12-01", createdAt: 9, note: "2" }),
      tx({ id: "early-a", date: "2026-12-01", createdAt: 1, note: "1" }),
    ]);
    expect(records.map((r) => r["備註"])).toEqual(["1", "2", "3"]);
  });

  it("沒有交易時只有標題列", () => {
    expect(exportAndParse([]).records).toEqual([]);
  });

  it("可傳入自訂欄位清單（之後加欄位只要改清單）", () => {
    const csv = buildTransactionsCsv({
      transactions: [tx({ id: "x", note: "n" })],
      accounts,
      categories,
      defaultCurrency: "TWD",
      columns: [...TRANSACTION_CSV_COLUMNS.slice(0, 1), { header: "ID", value: (t) => t.id }],
    });
    expect(parseCsv(csv)).toEqual([
      ["日期", "ID"],
      ["2026-12-01", "x"],
    ]);
  });
});

describe("檔名", () => {
  it("檔名含匯出時間", () => {
    const at = new Date(2026, 11, 12, 9, 5);
    expect(transactionsCsvFileName(at)).toBe("pocket-ledger-transactions-all-20261212-0905.csv");
  });
});

describe("T05 時間欄", () => {
  it("有時間的交易輸出 HH:mm，沒有時間的輸出空字串", () => {
    const { header, records } = exportAndParse([
      tx({ id: "t1", time: "08:15" }),
      tx({ id: "t2", date: "2026-12-02" }),
    ]);
    expect(header.slice(0, 2)).toEqual(["日期", "時間"]);
    const byDate = Object.fromEntries(records.map((r) => [r["日期"], r["時間"]]));
    expect(byDate).toEqual({ "2026-12-01": "08:15", "2026-12-02": "" });
  });
});

describe("T06 標籤欄", () => {
  it("多個標籤以分號分隔、依貼上順序；已刪除的標籤略過；沒有標籤留空", () => {
    const csv = buildTransactionsCsv({
      transactions: [
        tx({ id: "t1", tagIds: ["b", "gone", "a"] }),
        tx({ id: "t2", date: "2026-12-02" }),
      ],
      accounts,
      categories,
      defaultCurrency: "TWD",
      tags: [
        { id: "a", name: "報帳", sortOrder: 0 },
        { id: "b", name: "旅行", sortOrder: 1 },
      ],
    });
    const [header, ...rows] = parseCsv(csv);
    const at = header.indexOf("標籤");
    // 標籤欄之前的欄位順序不變；之後加的欄位（T16 外幣消費）接在標籤後面
    expect(at).toBe(header.indexOf("主幣別金額") + 1);
    expect(rows.map((r) => r[at])).toEqual(["旅行;報帳", ""]);
  });
});

describe("T16 外幣消費欄", () => {
  it("原幣別、原幣金額、海外手續費（主幣別）；一般交易留空", () => {
    const { records } = exportAndParse([
      tx({
        id: "jp",
        amount: 2619,
        originalCurrency: "JPY",
        originalAmount: 12000,
        foreignFee: 39,
      }),
      tx({
        id: "us",
        date: "2026-12-02",
        amount: 330,
        originalCurrency: "USD",
        originalAmount: 1050,
      }),
      tx({ id: "tw", date: "2026-12-03" }),
    ]);
    const pick = (r: Record<string, string>) => [
      r["金額"],
      r["原幣別"],
      r["原幣金額"],
      r["海外手續費"],
    ];
    expect(records.map(pick)).toEqual([
      ["2619", "JPY", "12000", "39"],
      ["330", "USD", "10.50", ""],
      ["100", "", "", ""],
    ]);
  });
});
