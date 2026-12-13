"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { useToast } from "@/components/Toast/ToastProvider";
import { Button } from "@/libs/design-system/components/button";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { canCopyTransaction, copyPrefill } from "@/project-library/dataTransfer/transactionCopy";
import type { Transaction } from "@/project-library/interface/ledger";
import { useOpenNewTransaction } from "./TransactionFormProvider";

/**
 * T10「複製一筆」：修改交易時表單裡的按鈕（TransactionForm 只放一行掛載點）。
 * 按下後把這張修改表單換成「記一筆」新增表單，帶入原交易已存檔的內容（不含這次還沒存的修改），
 * 日期今天、時間現在，存檔才寫入新的一筆；轉帳連手續費一起帶。規則見 dataTransfer/transactionCopy.ts。
 * 新增中、或是退款（不提供複製）時不顯示。
 */
export function CopyTransactionButton({ transaction }: { transaction?: Transaction }) {
  const { source } = useLedgerSource();
  const openNew = useOpenNewTransaction();
  const { show: showToast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!transaction || !canCopyTransaction(transaction)) return null;
  const tx = transaction;

  async function handleCopy() {
    setBusy(true);
    try {
      // 從資料庫找轉帳的手續費（feeForTransferId 沒有索引）；收支不必讀
      const all = tx.type === "transfer" ? await source.listTransactions() : [];
      const prefill = copyPrefill(tx, all);
      if (prefill) openNew(prefill);
    } catch (e) {
      console.error("複製失敗", e);
      showToast({ message: "複製失敗" });
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      className="h-10 w-full"
      disabled={busy}
      onClick={() => void handleCopy()}
    >
      <Copy aria-hidden />
      複製成新的一筆
    </Button>
  );
}
