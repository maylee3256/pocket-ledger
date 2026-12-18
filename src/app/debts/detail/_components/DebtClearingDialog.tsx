"use client";

import { useState, type FormEvent } from "react";
import { Money } from "@/components/Money/Money";
import { useToast } from "@/components/Toast/ToastProvider";
import { SettlementCategoryChips } from "@/components/Transaction/DebtFields";
import { Button } from "@/libs/design-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/libs/design-system/components/dialog";
import { Input } from "@/libs/design-system/components/input";
import { newId } from "@/libs/shared-library/newId";
import { appConfig } from "@/project-library/config/appConfig";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import {
  clearDebtEntries,
  debtClearingNet,
  type DebtClearingErrors,
} from "@/project-library/dataTransfer/debts";
import { todayISO } from "@/project-library/dataTransfer/transactions";
import type { Account, Category, Transaction } from "@/project-library/interface/ledger";

/**
 * 勾選銷帳（X08）：顯示勾選紀錄的合計；剛好抵銷就直接確認，
 * 有剩下的金額就選收入或支出分類，記成對象帳戶上的一筆差額。規則在 dataTransfer/debts.ts 的 clearDebtEntries。
 */
export function DebtClearingDialog({
  counterparty,
  selected,
  categories,
  onClose,
  onDone,
}: {
  counterparty: Account;
  selected: readonly Transaction[];
  categories: readonly Category[];
  onClose: () => void;
  /** 銷帳完成：關對話框、離開選取模式 */
  onDone: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const { show } = useToast();
  // 連按兩次確認也只寫同一組
  const [clearingId] = useState(() => newId());
  const [categoryId, setCategoryId] = useState("");
  const [date, setDate] = useState(() => todayISO());
  const [rateInput, setRateInput] = useState("");
  const [errors, setErrors] = useState<DebtClearingErrors>({});
  const [busy, setBusy] = useState(false);
  const { net, difference } = debtClearingNet(counterparty.id, selected);
  const currency = counterparty.currency;
  const foreign = currency !== appConfig.defaultCurrency;
  const kindLabel = difference?.type === "income" ? "收入" : "支出";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const [accounts, transactions] = await Promise.all([
        source.listAccounts(),
        source.listTransactions(),
      ]);
      const result = clearDebtEntries(
        {
          counterpartyId: counterparty.id,
          transactionIds: selected.map((t) => t.id),
          categoryId,
          date,
          rateInput,
        },
        {
          accounts,
          categories,
          transactions,
          clearingId,
          primaryCurrency: appConfig.defaultCurrency,
        },
      );
      if (result.errors) {
        setErrors(result.errors);
        return;
      }
      await source.saveTransactions(result.updated);
      notifyChanged();
      show({
        message: `已銷帳 ${selected.length} 筆${result.difference ? `，差額記為${kindLabel}` : ""}`,
      });
      onDone();
    } catch (err) {
      console.error("銷帳失敗", err);
      setErrors({ selection: "銷帳失敗，資料沒有變更" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>銷帳 {selected.length} 筆</DialogTitle>
          <DialogDescription>
            勾選的紀錄互相抵銷後移到「已銷帳」。之後可以取消銷帳。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-lg border bg-muted/40 p-3 text-sm" aria-live="polite">
            {difference ? (
              <>
                抵銷後剩{" "}
                <Money amount={difference.amount} currency={currency} className="font-semibold" />（
                {net > 0 ? "對方還欠你，不收了" : "多收的部分"}），記為一筆{kindLabel}。
              </>
            ) : (
              "剛好抵銷，沒有剩下的金額。"
            )}
          </div>

          {difference && (
            <>
              <section aria-label={`差額的${kindLabel}分類`} className="space-y-2">
                <h3 className="text-sm font-medium">{kindLabel}分類</h3>
                <SettlementCategoryChips
                  categories={categories}
                  kind={difference.type}
                  value={categoryId}
                  onChange={(id) => {
                    setCategoryId(id);
                    setErrors((e) => ({ ...e, category: undefined }));
                  }}
                />
                <FieldError message={errors.category} />
              </section>

              <label className="block space-y-1.5">
                <span className="text-sm font-medium">日期</span>
                <Input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="h-10 text-base"
                />
                <FieldError message={errors.date} />
              </label>

              {foreign && (
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium">
                    匯率（1 {currency} = ? {appConfig.defaultCurrency}）
                  </span>
                  <Input
                    inputMode="decimal"
                    value={rateInput}
                    onChange={(e) => setRateInput(e.target.value)}
                    className="h-10 text-base"
                  />
                  <FieldError message={errors.rate} />
                </label>
              )}
            </>
          )}

          <FieldError message={errors.selection} />

          <Button type="submit" size="lg" className="h-10 w-full" disabled={busy}>
            確認銷帳
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-xs text-destructive">
      {message}
    </p>
  );
}
