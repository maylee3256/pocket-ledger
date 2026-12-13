/**
 * 分類與借還款的顏色。分類沒自己選色時：子分類跟主分類；
 * 收入主分類用土黃，支出主分類依 id 配一個固定色（改名、排序都不會變色）。
 * 借還款不是分類（見 debts.ts），依動作固定：借出、借入淺紅，收款、還款淺藍。
 */
import type { Account, Category, ID, Transaction } from "../interface/ledger";
import { isDebtAccount } from "./accounts";
import { DEBT_ACTION_OPTIONS, type DebtAction } from "./debts";

export const INCOME_COLOR = "#c49a45";
export const DEBT_OPEN_COLOR = "#f4a3a3";
export const DEBT_SETTLE_COLOR = "#93c5fd";

/** 支出主分類的自動配色（不含收入、借還款用掉的土黃、淺紅、淺藍） */
const EXPENSE_COLORS = [
  "#0f766e",
  "#e8825a",
  "#7c6fd0",
  "#d9679b",
  "#4f9d69",
  "#3f7fbf",
  "#b5651d",
  "#64748b",
] as const;

/** 分類表單的色票 */
export const CATEGORY_COLOR_PRESETS = [
  { value: "#0f766e", label: "湖水青" },
  { value: INCOME_COLOR, label: "土黃" },
  { value: DEBT_OPEN_COLOR, label: "淺紅" },
  { value: DEBT_SETTLE_COLOR, label: "淺藍" },
  { value: "#e8825a", label: "橘" },
  { value: "#7c6fd0", label: "紫" },
  { value: "#d9679b", label: "桃紅" },
  { value: "#4f9d69", label: "綠" },
  { value: "#3f7fbf", label: "藍" },
  { value: "#b5651d", label: "咖啡" },
  { value: "#64748b", label: "灰" },
] as const;

export function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

/** 預設分類照順序拿不同色；其他分類用 id 雜湊 */
const SEEDED = [
  "food",
  "transport",
  "shopping",
  "housing",
  "entertainment",
  "medical",
  "education",
];

function autoExpenseColor(id: ID): string {
  const seeded = SEEDED.indexOf(id.replace("default-cat-", ""));
  const index =
    seeded >= 0 ? seeded : [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0);
  return EXPENSE_COLORS[index % EXPENSE_COLORS.length];
}

export function categoryColor(category: Category, parent?: Category): string {
  const own = category.color ?? parent?.color;
  if (own && isHexColor(own)) return own;
  if (category.kind === "income") return INCOME_COLOR;
  return autoExpenseColor(parent?.id ?? category.parentId ?? category.id);
}

/** 色塊上的圖示要用黑或白：取對比度較高的那個（WCAG 相對亮度） */
export function readableOn(hex: string): "#ffffff" | "#0a0a0a" {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.19 ? "#0a0a0a" : "#ffffff";
}

/** 備註裡的動作名稱（匯入資料前面可能還有匯率說明）；沒寫時依方向當作借出或收款 */
function debtActionOf(tx: Transaction, out: boolean): DebtAction {
  for (const part of tx.note?.split("・") ?? []) {
    const found = DEBT_ACTION_OPTIONS.find((o) => o.label === part);
    if (found) return found.value;
  }
  return out ? "lend" : "collect";
}

/** 一筆交易的顏色；一般轉帳、餘額調整、未分類回 undefined（用中性色） */
export function transactionColor(
  tx: Transaction,
  accountsById: ReadonlyMap<ID, Account>,
  categoriesById: ReadonlyMap<ID, Category>,
): string | undefined {
  if (tx.type === "transfer") {
    const from = accountsById.get(tx.accountId);
    const to = tx.toAccountId ? accountsById.get(tx.toAccountId) : undefined;
    const out = !!to && isDebtAccount(to);
    if (!out && !(from && isDebtAccount(from))) return undefined;
    const action = debtActionOf(tx, out);
    return action === "lend" || action === "borrow" ? DEBT_OPEN_COLOR : DEBT_SETTLE_COLOR;
  }
  const category = tx.categoryId ? categoriesById.get(tx.categoryId) : undefined;
  if (!category) return undefined;
  return categoryColor(
    category,
    category.parentId ? categoriesById.get(category.parentId) : undefined,
  );
}
