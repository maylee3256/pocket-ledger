import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import { assertValidAccount, assertValidTransaction } from "./ledgerIntegrity";
import { accountBalance, accountBalances } from "./balance";
import { buildAccountLedger } from "./accountLedger";
import {
  baseAmountOf,
  convertAmount,
  accountRateOn,
  accountRateRecords,
  defaultRateFor,
  impliedRate,
  latestRates,
  normalizeRateInput,
  recordAccountRate,
  sumIncomeExpenseInBase,
  valuationRates,
} from "./currency";
import { accountFromDraft, draftFromAccount } from "./accounts";
import { accountsSubtotal, netWorthSummary } from "./netWorth";
import {
  draftFromTransaction,
  newTransactionDraft,
  transactionFromDraft,
  type TransactionDraft,
} from "./transactions";

function account(id: string, currency: string, fields: Partial<Account> = {}): Account {
  return {
    id,
    name: id,
    type: "bank",
    currency,
    initialBalance: 0,
    archived: false,
    sortOrder: 0,
    ...fields,
  };
}

let seq = 0;
function tx(fields: Pick<Transaction, "type" | "amount" | "accountId"> & Partial<Transaction>) {
  seq += 1;
  return {
    id: `t${seq}`,
    date: "2026-12-01",
    createdAt: seq,
    updatedAt: seq,
    ...fields,
  } satisfies Transaction;
}

const twd = account("twd", "TWD", { sortOrder: 0 });
const usd = account("usd", "USD", { sortOrder: 1 });
const jpy = account("jpy", "JPY", { sortOrder: 2 });
const accounts = [twd, usd, jpy];
const byId = new Map(accounts.map((a) => [a.id, a]));

describe("normalizeRateInput", () => {
  it("去掉千分位、多餘的 0；小數點開頭或結尾也接受", () => {
    expect(normalizeRateInput("31.50")).toBe("31.5");
    expect(normalizeRateInput("031.5")).toBe("31.5");
    expect(normalizeRateInput(".2134")).toBe("0.2134");
    expect(normalizeRateInput("32.")).toBe("32");
    expect(normalizeRateInput(" 1,000.25 ")).toBe("1000.25");
  });

  it("0、負數、指數、超過 6 位小數都不合法", () => {
    for (const bad of ["", "0", "0.000", "-31", "1e3", "abc", "0.1234567", "1234567890"]) {
      expect(normalizeRateInput(bad)).toBeNull();
    }
    expect(normalizeRateInput("0.000001")).toBe("0.000001");
  });
});

describe("convertAmount：小數位數不同的幣別", () => {
  it("USD（2 位）→ TWD（0 位）：分換成元，四捨五入", () => {
    // $10.50 × 31.5 = 330.75 → 331
    expect(convertAmount(1050, "USD", "31.5", "TWD")).toBe(331);
    // $10.00 × 31.52 = 315.2 → 315
    expect(convertAmount(1000, "USD", "31.52", "TWD")).toBe(315);
  });

  it("JPY（0 位）→ TWD（0 位）", () => {
    // ¥1,000 × 0.2134 = 213.4 → 213；¥1,500 × 0.2134 = 320.1 → 320
    expect(convertAmount(1000, "JPY", "0.2134", "TWD")).toBe(213);
    expect(convertAmount(1500, "JPY", "0.2134", "TWD")).toBe(320);
  });

  it("JPY（0 位）→ USD（2 位）、TWD → USD：換成主幣別的最小單位（分）", () => {
    // ¥100 × 0.0067 = $0.67 → 67 分
    expect(convertAmount(100, "JPY", "0.0067", "USD")).toBe(67);
    // NT$1,000 × 0.0317 = $31.70 → 3170 分
    expect(convertAmount(1000, "TWD", "0.0317", "USD")).toBe(3170);
  });

  it("剛好 .5 遠離 0 進位；負數（餘額）與正數對稱", () => {
    // 1 分 × 50 = 0.5 元
    expect(convertAmount(1, "USD", "50", "TWD")).toBe(1);
    expect(convertAmount(-1, "USD", "50", "TWD")).toBe(-1);
    expect(convertAmount(-1050, "USD", "31.5", "TWD")).toBe(-331);
    // 0.49 元 → 0，不會出現 -0
    expect(Object.is(convertAmount(-1, "USD", "49", "TWD"), 0)).toBe(true);
  });

  it("用 BigInt 分數計算，沒有浮點誤差", () => {
    // 0.1 × 3 在浮點數是 0.30000000000000004；這裡 USD $0.10 × 3 = NT$0.3 → 0
    expect(convertAmount(10, "USD", "3", "TWD")).toBe(0);
    // ¥123,456,789 × 0.213456 = 26,352,592.352784 → 26,352,592
    expect(convertAmount(123456789, "JPY", "0.213456", "TWD")).toBe(26352592);
  });

  it("匯率不合法回 null", () => {
    expect(convertAmount(100, "USD", "0", "TWD")).toBeNull();
  });
});

describe("impliedRate", () => {
  it("由兩邊金額算出 1 單位轉出幣別 = ? 轉入幣別，四捨五入到 6 位小數", () => {
    // NT$3,150 → $100.50：1 USD = 31.343284 TWD
    expect(impliedRate(10050, "USD", 3150, "TWD")).toBe("31.343284");
    expect(impliedRate(10000, "JPY", 2134, "TWD")).toBe("0.2134");
    expect(impliedRate(10000, "USD", 3150, "TWD")).toBe("31.5");
    expect(impliedRate(0, "USD", 100, "TWD")).toBeNull();
  });
});

describe("baseAmountOf / sumIncomeExpenseInBase", () => {
  it("主幣別用 amount，外幣用存在交易上的 baseAmount", () => {
    expect(baseAmountOf(tx({ type: "expense", amount: 120, accountId: "twd" }), twd, "TWD")).toBe(
      120,
    );
    expect(
      baseAmountOf(
        tx({ type: "expense", amount: 1050, accountId: "usd", rate: "31.5", baseAmount: 331 }),
        usd,
        "TWD",
      ),
    ).toBe(331);
  });

  it("缺匯率（舊資料沒有 baseAmount）或帳戶找不到時排除並計數；轉帳不計入也不算缺匯率", () => {
    const result = sumIncomeExpenseInBase(
      [
        tx({ type: "expense", amount: 120, accountId: "twd" }),
        tx({ type: "income", amount: 5000, accountId: "jpy", rate: "0.2", baseAmount: 1000 }),
        tx({ type: "expense", amount: 999, accountId: "usd" }),
        tx({ type: "expense", amount: 5, accountId: "gone" }),
        tx({ type: "transfer", amount: 100, accountId: "usd", toAccountId: "twd", toAmount: 31 }),
      ],
      byId,
      "TWD",
    );
    expect(result).toEqual({
      summary: { income: 1000, expense: 120, net: 880 },
      missingRateCount: 2,
    });
  });
});

describe("跨幣別轉帳的餘額", () => {
  it("轉出帳戶減 amount（自身幣別），轉入帳戶加 toAmount（自身幣別）", () => {
    const transfer = tx({
      type: "transfer",
      amount: 315000,
      accountId: "twd",
      toAccountId: "usd",
      toAmount: 10000,
    });
    const balances = accountBalances(accounts, [transfer]);
    expect(balances.get("twd")).toBe(-315000);
    expect(balances.get("usd")).toBe(10000);
    expect(accountBalance(usd, [transfer])).toBe(10000);
    expect(buildAccountLedger(usd, [transfer]).entries[0].delta).toBe(10000);
  });

  it("同幣別轉帳沒有 toAmount，轉入帳戶加 amount（舊資料照常）", () => {
    const usd2 = account("usd2", "USD");
    const transfer = tx({ type: "transfer", amount: 500, accountId: "usd", toAccountId: "usd2" });
    expect(accountBalances([usd, usd2], [transfer]).get("usd2")).toBe(500);
  });
});

describe("latestRates / valuationRates / defaultRateFor", () => {
  const txs = [
    tx({ type: "expense", amount: 100, accountId: "usd", rate: "30", date: "2026-11-01" }),
    tx({ type: "expense", amount: 100, accountId: "usd", rate: "31.5", date: "2026-12-01" }),
    // 主幣別 → JPY 的轉帳：¥10,000 用了 NT$2,134
    tx({
      type: "transfer",
      amount: 2134,
      accountId: "twd",
      toAccountId: "jpy",
      toAmount: 10000,
      date: "2026-12-02",
    }),
    // 兩個外幣互轉沒有主幣別資訊，不採用
    tx({
      type: "transfer",
      amount: 100,
      accountId: "usd",
      toAccountId: "jpy",
      toAmount: 15000,
      date: "2026-12-10",
    }),
  ];

  it("每個外幣取最近一筆有匯率的交易；轉帳用隱含匯率", () => {
    const latest = latestRates(txs, accounts, "TWD");
    expect(latest.get("USD")?.rate).toBe("31.5");
    expect(latest.get("JPY")?.rate).toBe("0.2134");
    expect(latest.has("TWD")).toBe(false);
  });

  it("淨資產估值：帳戶上設定的匯率優先，沒有才用最近一筆交易的匯率", () => {
    const latest = latestRates(txs, accounts, "TWD");
    const manualUsd = account("usd", "USD", { exchangeRate: "32", sortOrder: 1 });
    const rates = valuationRates([twd, manualUsd, jpy], latest, "TWD");
    expect(rates.get("USD")).toBe("32");
    expect(rates.get("JPY")).toBe("0.2134");
    expect(valuationRates([twd, account("eur", "EUR")], new Map(), "TWD").has("EUR")).toBe(false);
  });

  it("記帳表單預設：最近一筆交易的匯率優先，沒有才用帳戶設定，都沒有是空字串", () => {
    const latest = latestRates(txs, accounts, "TWD");
    const withManual = [account("usd", "USD", { exchangeRate: "32" })];
    expect(defaultRateFor("USD", latest, withManual)).toBe("31.5");
    expect(defaultRateFor("USD", new Map(), withManual)).toBe("32");
    expect(defaultRateFor("EUR", latest, withManual)).toBe("");
  });
});

describe("R08 有日期的估值匯率紀錄", () => {
  const dated = account("usd", "USD", {
    exchangeRates: [
      { date: "2026-03-01", rate: "32" },
      { date: "2026-01-01", rate: "30.50" },
    ],
  });

  it("依日期排序；舊的單一匯率當成最早、沒有日期的一筆", () => {
    expect(accountRateRecords(dated)).toEqual([
      { date: "2026-01-01", rate: "30.5" },
      { date: "2026-03-01", rate: "32" },
    ]);
    const legacy = account("usd", "USD", {
      exchangeRate: "29",
      exchangeRates: dated.exchangeRates,
    });
    expect(accountRateRecords(legacy)[0]).toEqual({ date: "", rate: "29" });
  });

  it("某天用日期 ≤ 該天的最近一筆（含當天）；省略日期用最新一筆；之前沒有紀錄回 undefined", () => {
    expect(accountRateOn(dated, "2025-12-31")).toBeUndefined();
    expect(accountRateOn(dated, "2026-02-28")?.rate).toBe("30.5");
    expect(accountRateOn(dated, "2026-03-01")?.rate).toBe("32");
    expect(accountRateOn(dated)?.rate).toBe("32");
    expect(accountRateOn(account("usd", "USD", { exchangeRate: "29" }), "2000-01-01")?.rate).toBe(
      "29",
    );
  });

  it("valuationRates 帶 asOf：該天以前沒有紀錄時用交易匯率；同幣別多帳戶取日期最近的", () => {
    const latest = new Map([["USD", { rate: "31" }]]);
    expect(valuationRates([dated], latest, "TWD", "2025-12-31").get("USD")).toBe("31");
    expect(valuationRates([dated], latest, "TWD", "2026-02-01").get("USD")).toBe("30.5");
    expect(valuationRates([dated], latest, "TWD").get("USD")).toBe("32");
    const other = account("usd2", "USD", {
      sortOrder: 5,
      exchangeRates: [{ date: "2026-02-01", rate: "31.2" }],
    });
    expect(valuationRates([dated, other], new Map(), "TWD", "2026-02-15").get("USD")).toBe("31.2");
    expect(valuationRates([dated, other], new Map(), "TWD", "2026-03-15").get("USD")).toBe("32");
  });

  it("recordAccountRate：跟最新一筆相同不變；不同就記今天一筆；同一天再改覆蓋當天那筆", () => {
    expect(recordAccountRate(dated, "32", "2026-04-01")).toEqual({
      exchangeRates: accountRateRecords(dated),
    });
    const added = recordAccountRate(dated, "33", "2026-04-01");
    expect(added.exchangeRates?.map((r) => [r.date, r.rate])).toEqual([
      ["2026-01-01", "30.5"],
      ["2026-03-01", "32"],
      ["2026-04-01", "33"],
    ]);
    const overwritten = recordAccountRate(added, "33.5", "2026-04-01");
    expect(overwritten.exchangeRates?.at(-1)).toEqual({ date: "2026-04-01", rate: "33.5" });
    expect(overwritten.exchangeRates).toHaveLength(3);
    // 不改動輸入
    expect(added.exchangeRates?.at(-1)?.rate).toBe("33");
    // 舊的單一匯率保留成最早的一筆，新值記在今天
    expect(recordAccountRate({ exchangeRate: "29" }, "30", "2026-04-01")).toEqual({
      exchangeRate: "29",
      exchangeRates: [{ date: "2026-04-01", rate: "30" }],
    });
    expect(recordAccountRate({ exchangeRate: "29" }, "29", "2026-04-01")).toEqual({
      exchangeRate: "29",
    });
  });
});

describe("淨資產與群組小計換算", () => {
  const balances = new Map([
    ["twd", 50000],
    ["usd", 10050], // $100.50
    ["jpy", -20000], // 信用卡欠 ¥20,000
  ]);

  it("外幣依幣別換算後併入主幣別；資產負債分開換算", () => {
    const rates = new Map([
      ["USD", "31.5"],
      ["JPY", "0.2134"],
    ]);
    const summary = netWorthSummary(accounts, balances, "TWD", rates);
    // $100.50 × 31.5 = 3165.75 → 3166；¥20,000 × 0.2134 = 4268
    expect(summary.primary).toEqual({
      currency: "TWD",
      assets: 53166,
      liabilities: 4268,
      netWorth: 48898,
    });
    expect(summary.foreign.map((f) => [f.currency, f.netWorth, f.converted?.netWorth])).toEqual([
      ["JPY", -20000, -4268],
      ["USD", 10050, 3166],
    ]);
  });

  it("缺匯率的幣別不併入，另列且沒有 converted", () => {
    const summary = netWorthSummary(accounts, balances, "TWD", new Map([["USD", "31.5"]]));
    expect(summary.primary.netWorth).toBe(53166);
    const jpyTotals = summary.foreign.find((f) => f.currency === "JPY");
    expect(jpyTotals?.rate).toBeUndefined();
    expect(jpyTotals?.converted).toBeUndefined();
  });

  it("群組小計：只有外幣帳戶的群組有匯率時也有主幣別小計，並標示含換算", () => {
    expect(accountsSubtotal([usd], balances, "TWD", new Map([["USD", "31.5"]]))).toEqual({
      primary: { currency: "TWD", total: 3166 },
      includesConverted: true,
      foreign: [{ currency: "USD", total: 10050, convertedTotal: 3166 }],
    });
    expect(accountsSubtotal([usd], balances, "TWD")).toEqual({
      primary: null,
      includesConverted: false,
      foreign: [{ currency: "USD", total: 10050 }],
    });
  });
});

describe("完成條件：匯率存在交易上不回溯變動", () => {
  const categories: Category[] = [
    { id: "food", name: "餐飲", kind: "expense", archived: false, sortOrder: 0 },
  ];
  const base: Omit<TransactionDraft, "accountId" | "amountInput" | "rateInput"> = {
    type: "expense",
    toAccountId: "",
    categoryId: "food",
    date: "2026-12-01",
    time: "",
    note: "",
    feeInput: "",
    feeCategoryId: "",
    toAmountInput: "",
  };

  it("存檔時固定 baseAmount；之後改帳戶估值匯率、記了不同匯率的交易，舊交易的換算都不變", () => {
    const saved = transactionFromDraft(
      { ...base, accountId: "usd", amountInput: "10.5", rateInput: "31.50" },
      { accounts, categories, base: { id: "old", createdAt: 1 }, now: 1, primaryCurrency: "TWD" },
    ).transaction!;
    expect(saved).toMatchObject({ amount: 1050, rate: "31.5", baseAmount: 331 });
    expect(() => assertValidTransaction(saved)).not.toThrow();

    const before = sumIncomeExpenseInBase([saved], byId, "TWD").summary;

    // 之後：帳戶估值匯率改成 40，又記了一筆匯率 33 的交易
    const changedUsd = account("usd", "USD", { exchangeRate: "40", sortOrder: 1 });
    const changedAccounts = [twd, changedUsd, jpy];
    const later = transactionFromDraft(
      { ...base, accountId: "usd", amountInput: "10.5", rateInput: "33", date: "2026-12-20" },
      {
        accounts: changedAccounts,
        categories,
        base: { id: "new", createdAt: 2 },
        now: 2,
        primaryCurrency: "TWD",
      },
    ).transaction!;
    expect(later.baseAmount).toBe(347); // 10.5 × 33 = 346.5 → 347

    const after = sumIncomeExpenseInBase(
      [saved],
      new Map(changedAccounts.map((a) => [a.id, a])),
      "TWD",
    ).summary;
    expect(after).toEqual(before);
    expect(after.expense).toBe(331);

    // 預設匯率改變了（記帳表單會帶 33），但舊交易打開來仍是當初的匯率
    const latest = latestRates([saved, later], changedAccounts, "TWD");
    expect(defaultRateFor("USD", latest, changedAccounts)).toBe("33");
    expect(draftFromTransaction(saved, changedAccounts).rateInput).toBe("31.5");
  });

  it("外幣收支沒填匯率不能存；改成主幣別帳戶時清掉 rate／baseAmount", () => {
    const ctx = {
      accounts,
      categories,
      base: { id: "x", createdAt: 1 },
      now: 1,
      primaryCurrency: "TWD",
    };
    expect(
      transactionFromDraft({ ...base, accountId: "jpy", amountInput: "1000", rateInput: "" }, ctx)
        .errors?.rate,
    ).toBe("請輸入匯率（1 JPY = ? TWD）");
    expect(
      transactionFromDraft({ ...base, accountId: "jpy", amountInput: "1000", rateInput: "0" }, ctx)
        .errors?.rate,
    ).toMatch(/大於 0/);

    const jpyTx = transactionFromDraft(
      { ...base, accountId: "jpy", amountInput: "1000", rateInput: "0.2134" },
      ctx,
    ).transaction!;
    expect(jpyTx).toMatchObject({ amount: 1000, rate: "0.2134", baseAmount: 213 });

    const moved = transactionFromDraft(
      { ...draftFromTransaction(jpyTx, accounts), accountId: "twd" },
      { ...ctx, base: jpyTx },
    ).transaction!;
    expect(moved.amount).toBe(1000);
    expect(moved).not.toHaveProperty("rate");
    expect(moved).not.toHaveProperty("baseAmount");
  });

  it("新增草稿：外幣帳戶帶入預設匯率，主幣別帳戶不帶", () => {
    const rateFor = () => "31.5";
    expect(newTransactionDraft(accounts, { preferredAccountId: "usd", rateFor }).rateInput).toBe(
      "31.5",
    );
    expect(newTransactionDraft(accounts, { preferredAccountId: "twd", rateFor }).rateInput).toBe(
      "",
    );
  });

  it("外幣轉出帳戶的手續費也要匯率，存在手續費支出上", () => {
    const fees: Category[] = [
      ...categories,
      { id: "fee", name: "手續費", kind: "expense", archived: false, sortOrder: 1 },
    ];
    const result = transactionFromDraft(
      {
        ...base,
        type: "transfer",
        categoryId: "",
        accountId: "usd",
        toAccountId: "twd",
        amountInput: "100",
        toAmountInput: "3150",
        feeInput: "1.5",
        feeCategoryId: "fee",
        rateInput: "31.5",
      },
      { accounts, categories: fees, base: { id: "tr", createdAt: 1 }, now: 1 },
    );
    expect(result.transaction).toMatchObject({ amount: 10000, toAmount: 3150 });
    expect(result.transaction).not.toHaveProperty("baseAmount");
    // $1.50 × 31.5 = 47.25 → 47
    expect(result.fee).toMatchObject({ amount: 150, rate: "31.5", baseAmount: 47 });
  });
});

describe("資料檢查", () => {
  it("rate、baseAmount、toAmount、exchangeRate 的格式", () => {
    const ok = { id: "a", amount: 1 };
    expect(() => assertValidTransaction({ ...ok, baseAmount: 0 })).not.toThrow();
    expect(() => assertValidTransaction({ ...ok, baseAmount: 1.5 })).toThrow();
    expect(() => assertValidTransaction({ ...ok, baseAmount: -1 })).toThrow();
    expect(() => assertValidTransaction({ ...ok, toAmount: 0 })).toThrow();
    expect(() => assertValidTransaction({ ...ok, rate: "abc" })).toThrow();
    expect(() => assertValidAccount(account("u", "USD", { exchangeRate: "-1" }))).toThrow();
    expect(() => assertValidAccount(account("u", "USD", { exchangeRate: "31.5" }))).not.toThrow();
    const rec = (date: string, rate: string) =>
      account("u", "USD", { exchangeRates: [{ date, rate }] });
    expect(() => assertValidAccount(rec("2026-02-28", "31.5"))).not.toThrow();
    expect(() => assertValidAccount(rec("2026-02-30", "31.5"))).toThrow();
    expect(() => assertValidAccount(rec("2026/02/01", "31.5"))).toThrow();
    expect(() => assertValidAccount(rec("2026-02-01", "0"))).toThrow();
    const dup = account("u", "USD", {
      exchangeRates: [
        { date: "2026-02-01", rate: "31" },
        { date: "2026-02-01", rate: "32" },
      ],
    });
    expect(() => assertValidAccount(dup)).toThrow(/同一天/);
  });
});

describe("帳戶表單的估值匯率", () => {
  const base = { id: "a", sortOrder: 0 };
  const draft = { ...draftFromAccount(), name: "美金", currency: "USD", exchangeRate: "31.50" };

  it("外幣帳戶記成今天一筆標準化後的紀錄；主幣別帳戶、空白都不存；格式錯誤擋下", () => {
    const saved = accountFromDraft(draft, base, "TWD", "2026-12-13").account;
    expect(saved?.exchangeRates).toEqual([{ date: "2026-12-13", rate: "31.5" }]);
    expect(saved).not.toHaveProperty("exchangeRate");
    expect(draftFromAccount(saved).exchangeRate).toBe("31.5");
    const twd = accountFromDraft({ ...draft, currency: "TWD" }, saved!, "TWD").account;
    expect(twd).not.toHaveProperty("exchangeRates");
    expect(twd).not.toHaveProperty("exchangeRate");
    expect(
      accountFromDraft({ ...draft, exchangeRate: " " }, base, "TWD").account,
    ).not.toHaveProperty("exchangeRates");
    expect(
      accountFromDraft({ ...draft, exchangeRate: "abc" }, base, "TWD").errors?.exchangeRate,
    ).toMatch(/大於 0/);
  });

  it("修改帳戶：同一天改匯率覆蓋當天那筆；隔天改新增一筆；沒改或清空不動既有紀錄", () => {
    const day1 = accountFromDraft(draft, base, "TWD", "2026-12-13").account!;
    const again = accountFromDraft({ ...draft, exchangeRate: "32" }, day1, "TWD", "2026-12-13");
    expect(again.account?.exchangeRates).toEqual([{ date: "2026-12-13", rate: "32" }]);
    const day2 = accountFromDraft(
      { ...draft, exchangeRate: "33" },
      again.account!,
      "TWD",
      "2026-12-14",
    );
    expect(day2.account?.exchangeRates).toEqual([
      { date: "2026-12-13", rate: "32" },
      { date: "2026-12-14", rate: "33" },
    ]);
    const unchanged = accountFromDraft(
      draftFromAccount(day2.account),
      day2.account!,
      "TWD",
      "2026-12-20",
    );
    expect(unchanged.account?.exchangeRates).toEqual(day2.account?.exchangeRates);
    const cleared = accountFromDraft(
      { ...draft, exchangeRate: "" },
      day2.account!,
      "TWD",
      "2026-12-20",
    );
    expect(cleared.account?.exchangeRates).toEqual(day2.account?.exchangeRates);
  });

  it("舊資料只有沒日期的 exchangeRate：表單帶出它；改了值才另記今天一筆，舊值保留給過去月份", () => {
    const legacy = account("a", "USD", { name: "美金", exchangeRate: "30" });
    expect(draftFromAccount(legacy).exchangeRate).toBe("30");
    const same = accountFromDraft(draftFromAccount(legacy), legacy, "TWD", "2026-12-13").account;
    expect(same).toMatchObject({ exchangeRate: "30" });
    expect(same).not.toHaveProperty("exchangeRates");
    const changed = accountFromDraft(
      { ...draftFromAccount(legacy), exchangeRate: "31" },
      legacy,
      "TWD",
      "2026-12-13",
    ).account;
    expect(changed).toMatchObject({
      exchangeRate: "30",
      exchangeRates: [{ date: "2026-12-13", rate: "31" }],
    });
  });
});
