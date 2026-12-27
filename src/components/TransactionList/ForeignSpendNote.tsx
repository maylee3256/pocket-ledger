import { Money } from "@/components/Money/Money";
import { cn } from "@/libs/shared-library/utils";
import { isForeignSpend } from "@/project-library/dataTransfer/foreignSpend";
import type { Transaction } from "@/project-library/interface/ledger";

/**
 * T16：主幣別帳戶外幣消費的小字，例如「¥12,000・含手續費 NT$39」。
 * 放在交易列金額下方，對帳時一眼看出哪筆是外幣、原始金額多少。不是外幣消費時不輸出。
 */
export function ForeignSpendNote({
  tx,
  currency,
  className,
}: {
  tx: Pick<Transaction, "originalCurrency" | "originalAmount" | "foreignFee">;
  /** 交易帳戶的幣別（主幣別），手續費用它顯示 */
  currency: string;
  className?: string;
}) {
  if (!isForeignSpend(tx)) return null;
  return (
    <span className={cn("text-xs text-muted-foreground", className)}>
      <Money amount={tx.originalAmount!} currency={tx.originalCurrency} flow="none" />
      {tx.foreignFee !== undefined && tx.foreignFee > 0 && (
        <>
          ・含手續費 <Money amount={tx.foreignFee} currency={currency} flow="none" />
        </>
      )}
    </span>
  );
}
