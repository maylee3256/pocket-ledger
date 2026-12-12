import { cn } from "@/libs/shared-library/utils";
import { formatAmount } from "@/project-library/dataTransfer/money";

/**
 * 畫面上所有金額都經過這個元件顯示（L01 起的約定）。
 * 之後 S03「隱藏金額」只要改這裡，就能一次遮住所有頁面的金額，
 * 所以元件內不要假設外層會自己格式化，也不要在別處直接呼叫 formatAmount 顯示金額。
 * （toast、aria 等純文字情境可以用 formatAmount，但 S03 要一併檢查。）
 */
export type MoneyTone =
  /** 不上色 */
  | "plain"
  /** 依正負上色：負數用 destructive */
  | "signed"
  /** 支出／收入／轉帳的語意色 */
  | "expense"
  | "income"
  | "transfer";

export interface MoneyProps {
  /** 整數最小單位（見 dataTransfer/money.ts） */
  amount: number;
  currency?: string;
  tone?: MoneyTone;
  /** 在正數前加「+」，例如收入列表 */
  showPlus?: boolean;
  className?: string;
}

const toneClass: Record<Exclude<MoneyTone, "signed">, string> = {
  plain: "",
  expense: "text-foreground",
  income: "text-primary",
  transfer: "text-muted-foreground",
};

export function Money({
  amount,
  currency = "TWD",
  tone = "plain",
  showPlus,
  className,
}: MoneyProps) {
  const text = formatAmount(amount, currency);
  const color = tone === "signed" ? (amount < 0 ? "text-destructive" : "") : toneClass[tone];
  return (
    <span className={cn("tabular-nums", color, className)} data-money>
      {showPlus && amount > 0 ? "+" : ""}
      {text}
    </span>
  );
}
