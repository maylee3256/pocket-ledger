/**
 * T10 複製一筆：從既有交易開一張「新增」表單，帶入內容、日期今天、時間現在；存檔時是全新的一筆
 * （TransactionForm 的 newBase：新 id、新建立時間）。帶入規則在 transactionPrefill.ts。
 *
 * - 轉帳的手續費（T03）一起複製：手續費金額與分類帶進表單，存檔時另記一筆新的手續費支出。
 * - 退款（T12）不提供複製：退款一定要指向某筆支出、受「累計不超過原金額」限制，複製成新的一筆
 *   沒有意義；照一般收入複製又會帶著支出分類（表單會清掉），容易記成一筆假的收入。要再退一次請用「記退款」。
 * - 不帶的欄位：id、日期、時間、匯率（用同幣別上一次的）、分期、對帳狀態、匯入指紋、手續費關聯、退款關聯。
 */
import type { Transaction, TransactionPrefill } from "../interface/ledger";
import { prefillFromTransaction } from "./transactionPrefill";
import { findTransferFee } from "./transactions";

export function canCopyTransaction(tx: Pick<Transaction, "type" | "refundOfId">): boolean {
  return !tx.refundOfId;
}

/** 複製用的初始值；transactions 是資料庫目前的交易（找轉帳的手續費）。不能複製回 undefined */
export function copyPrefill(
  tx: Transaction,
  transactions: readonly Transaction[],
): TransactionPrefill | undefined {
  if (!canCopyTransaction(tx)) return undefined;
  const fee = tx.type === "transfer" ? findTransferFee(tx.id, transactions) : undefined;
  return prefillFromTransaction(tx, fee);
}
