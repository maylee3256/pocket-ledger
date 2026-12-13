import dayjs from "dayjs";
import { baseAmountOf } from "./currency";
import type {
  Account,
  Category,
  CurrencyCode,
  ID,
  Tag,
  Transaction,
  TransactionType,
} from "../interface/ledger";
import { toCsv } from "./csv";
import { minorDigits } from "./money";
import { compareTransactionsDesc } from "./transactionQuery";

/**
 * 交易明細 CSV 匯出（D03）。給 Excel／Numbers 看的：名稱而非 id、金額換算成一般數字。
 * 金額一律為正數，方向看「類型」欄；轉帳不計入收支，跟 App 內的規則一致。
 */

export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  expense: "支出",
  income: "收入",
  transfer: "轉帳",
};

export interface TransactionCsvContext {
  accounts: ReadonlyMap<ID, Account>;
  categories: ReadonlyMap<ID, Category>;
  /** 帳戶不存在時（例如舊備份）用的幣別；也是 T13「主幣別金額」欄的主幣別 */
  defaultCurrency: CurrencyCode;
  /** T06 標籤；省略時標籤欄留空 */
  tags?: ReadonlyMap<ID, Tag>;
}

/** T06：多個標籤以「;」分隔（D04 匯入的格式也是分號），已刪除的標籤略過 */
export const CSV_TAG_SEPARATOR = ";";

export interface TransactionCsvColumn {
  header: string;
  value: (tx: Transaction, ctx: TransactionCsvContext) => string;
}

/** 交易本身不存幣別，跟著轉出帳戶 */
function currencyOf(tx: Transaction, ctx: TransactionCsvContext): CurrencyCode {
  return ctx.accounts.get(tx.accountId)?.currency ?? ctx.defaultCurrency;
}

function accountName(id: ID | undefined, ctx: TransactionCsvContext): string {
  if (!id) return "";
  // 找不到時留 id，至少能追查是哪個帳戶
  return ctx.accounts.get(id)?.name ?? id;
}

/** [主分類, 子分類]；parentId 指到不存在的分類時當主分類，跟 buildCategoryTree 一致 */
function categoryNames(tx: Transaction, ctx: TransactionCsvContext): [string, string] {
  if (!tx.categoryId) return ["", ""];
  const category = ctx.categories.get(tx.categoryId);
  if (!category) return [tx.categoryId, ""];
  const parent = category.parentId ? ctx.categories.get(category.parentId) : undefined;
  return parent ? [parent.name, category.name] : [category.name, ""];
}

/**
 * 欄位定義集中在這裡，順序就是 CSV 的欄位順序。
 * Transaction 加欄位時只要在這裡加一行（T05 的「時間」就是這樣加的）。
 */
export const TRANSACTION_CSV_COLUMNS: readonly TransactionCsvColumn[] = [
  { header: "日期", value: (tx) => tx.date },
  { header: "時間", value: (tx) => tx.time ?? "" },
  { header: "類型", value: (tx) => TRANSACTION_TYPE_LABELS[tx.type] ?? tx.type },
  { header: "金額", value: (tx, ctx) => formatMinorAmount(tx.amount, currencyOf(tx, ctx)) },
  { header: "幣別", value: (tx, ctx) => currencyOf(tx, ctx) },
  { header: "帳戶", value: (tx, ctx) => accountName(tx.accountId, ctx) },
  {
    header: "轉入帳戶",
    value: (tx, ctx) => (tx.type === "transfer" ? accountName(tx.toAccountId, ctx) : ""),
  },
  { header: "主分類", value: (tx, ctx) => categoryNames(tx, ctx)[0] },
  { header: "子分類", value: (tx, ctx) => categoryNames(tx, ctx)[1] },
  { header: "備註", value: (tx) => tx.note ?? "" },
  // T13：跨幣別轉帳的轉入金額（轉入帳戶幣別）；同幣別轉帳留空
  {
    header: "轉入金額",
    value: (tx, ctx) => {
      const to = tx.toAccountId ? ctx.accounts.get(tx.toAccountId) : undefined;
      return tx.toAmount !== undefined && to ? formatMinorAmount(tx.toAmount, to.currency) : "";
    },
  },
  // T13：外幣收支記帳時的匯率（1 單位帳戶幣別 = ? 主幣別）與換算後的主幣別金額；缺匯率留空
  { header: "匯率", value: (tx) => tx.rate ?? "" },
  {
    header: "主幣別金額",
    value: (tx, ctx) => {
      const base = baseAmountOf(tx, ctx.accounts.get(tx.accountId), ctx.defaultCurrency);
      return base === null ? "" : formatMinorAmount(base, ctx.defaultCurrency);
    },
  },
  {
    // 放最後：之前匯出的欄位順序不變，自己寫的試算表公式不會錯位
    header: "標籤",
    value: (tx, ctx) =>
      (tx.tagIds ?? [])
        .map((id) => ctx.tags?.get(id)?.name)
        .filter(Boolean)
        .join(CSV_TAG_SEPARATOR),
  },
];

/**
 * 整數最小單位 → 不含千分位與幣號的十進位字串，例如 USD 1250 → "12.50"、TWD 150 → "150"。
 * 用字串插入小數點而不是除法，避免浮點誤差。
 */
export function formatMinorAmount(amount: number, currency: CurrencyCode): string {
  const digits = minorDigits(currency);
  const sign = amount < 0 ? "-" : "";
  const abs = String(Math.abs(amount));
  if (digits === 0) return sign + abs;
  const padded = abs.padStart(digits + 1, "0");
  return `${sign}${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
}

export interface BuildTransactionsCsvInput {
  transactions: readonly Transaction[];
  accounts: readonly Account[];
  categories: readonly Category[];
  defaultCurrency: CurrencyCode;
  tags?: readonly Tag[];
  columns?: readonly TransactionCsvColumn[];
}

/** 產生 CSV 文字（含 BOM）。依日期由舊到新排列，跟一般試算表的閱讀習慣一致 */
export function buildTransactionsCsv({
  transactions,
  accounts,
  categories,
  defaultCurrency,
  tags = [],
  columns = TRANSACTION_CSV_COLUMNS,
}: BuildTransactionsCsvInput): string {
  const ctx: TransactionCsvContext = {
    accounts: new Map(accounts.map((a) => [a.id, a])),
    categories: new Map(categories.map((c) => [c.id, c])),
    defaultCurrency,
    tags: new Map(tags.map((t) => [t.id, t])),
  };
  // 反轉 App 共用的排序規則（之後加上時間排序也會自動跟上）
  const sorted = [...transactions].sort((a, b) => compareTransactionsDesc(b, a));
  return toCsv([
    columns.map((c) => c.header),
    ...sorted.map((tx) => columns.map((c) => c.value(tx, ctx))),
  ]);
}

/** 匯出範圍：全部，或某個月份（YYYY-MM） */
export type TransactionsCsvRange = { kind: "all" } | { kind: "month"; month: string };

/** 範圍 → listTransactions 的 from／to（含頭含尾） */
export function csvRangeQuery(range: TransactionsCsvRange): { from?: string; to?: string } {
  if (range.kind === "all") return {};
  const start = dayjs(`${range.month}-01`);
  return { from: start.format("YYYY-MM-DD"), to: start.endOf("month").format("YYYY-MM-DD") };
}

export function transactionsCsvFileName(range: TransactionsCsvRange, at: Date | number): string {
  const scope = range.kind === "all" ? "all" : range.month.replace("-", "");
  return `pocket-ledger-transactions-${scope}-${dayjs(at).format("YYYYMMDD-HHmm")}.csv`;
}
