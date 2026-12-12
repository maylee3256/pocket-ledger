"use client";

import { useState } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { BottomSheet } from "@/components/BottomSheet/BottomSheet";
import { Money } from "@/components/Money/Money";
import { useToast } from "@/components/Toast/ToastProvider";
import {
  TransactionForm,
  type TransactionFormSubmission,
} from "@/components/Transaction/TransactionForm";
import { Button } from "@/libs/design-system/components/button";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { evaluateAmountInput } from "@/project-library/dataTransfer/amountInput";
import {
  buildInstallments,
  INSTALLMENT_COUNT_MAX,
  INSTALLMENT_COUNT_MIN,
  installmentDates,
  installmentTemplate,
  splitInstallments,
  type InstallmentGroup,
} from "@/project-library/dataTransfer/installments";
import type { CurrencyCode, ISODate } from "@/project-library/interface/ledger";
import type { InstallmentLists } from "./InstallmentManager";

const DEFAULT_COUNT = 6;

/**
 * 新增或整組修改一組分期。上半部是記帳表單（金額是總額、日期是第一期），下面加上期數與每期金額預覽。
 * 整組修改會重新產生每一期（個別改過的期數會回到範本）；刪除會刪掉這組的全部期數。
 */
export function InstallmentSheet({
  open,
  onOpenChange,
  formKey,
  group,
  lists,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  formKey: number;
  /** 省略為新增 */
  group?: InstallmentGroup;
  lists: InstallmentLists;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const { show: showToast } = useToast();
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const deleting = confirmDelete === formKey;

  async function handleDelete() {
    if (!group) return;
    if (!deleting) return setConfirmDelete(formKey);
    try {
      await source.saveTransactions([], { deleteIds: group.transactions.map((t) => t.id) });
      notifyChanged();
      onOpenChange(false);
      showToast({ message: `已刪除分期的 ${group.transactions.length} 筆交易` });
    } catch (e) {
      showToast({ message: `刪除失敗：${e instanceof Error ? e.message : String(e)}` });
    }
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={group ? "修改分期" : "新增分期"}
      description="輸入總額、帳戶、分類與期數"
      headerActions={
        group && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => void handleDelete()}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 aria-hidden />
            {deleting ? "確定刪除整組？" : "刪除"}
          </Button>
        )
      }
      onOpenAutoFocus={(e) => e.preventDefault()}
      size="full"
    >
      <InstallmentEditor
        key={formKey}
        group={group}
        lists={lists}
        onSaved={(count) => {
          notifyChanged();
          onOpenChange(false);
          showToast({ message: group ? `已更新 ${count} 期` : `已記下 ${count} 期分期` });
        }}
      />
    </BottomSheet>
  );
}

function InstallmentEditor({
  group,
  lists,
  onSaved,
}: {
  group?: InstallmentGroup;
  lists: InstallmentLists;
  onSaved: (count: number) => void;
}) {
  const { source } = useLedgerSource();
  const [count, setCount] = useState(group?.count ?? DEFAULT_COUNT);
  const [transaction] = useState(() => (group ? installmentTemplate(group) : undefined));

  async function handleSubmit({ transaction: tx }: TransactionFormSubmission) {
    const { transactions, deleteIds } = buildInstallments(tx, count, {
      existing: group?.transactions,
    });
    await source.saveTransactions(transactions, { deleteIds });
    onSaved(transactions.length);
  }

  return (
    <TransactionForm
      accounts={lists.accounts}
      categories={lists.categories}
      transaction={transaction}
      initialType="expense"
      rateDefaults={lists.rateDefaults}
      onSubmit={handleSubmit}
      recurring={{
        dateLabel: "第一期",
        hideTransfer: true,
        extraFields: (date, { amountInput, currency }) => (
          <InstallmentFields
            date={date}
            count={count}
            onCount={setCount}
            amountInput={amountInput}
            currency={currency}
          />
        ),
      }}
    />
  );
}

function InstallmentFields({
  date,
  count,
  onCount,
  amountInput,
  currency,
}: {
  date: ISODate;
  count: number;
  onCount: (n: number) => void;
  amountInput: string;
  currency: CurrencyCode;
}) {
  const evaluated = evaluateAmountInput(amountInput, currency);
  const total = evaluated.error ? null : evaluated.amount;
  const parts = total !== null && total >= count ? splitInstallments(total, count) : null;
  const dates = installmentDates(date, count);
  return (
    <section aria-labelledby="installment-count-label" className="space-y-3 border-t pt-4">
      <h3 id="installment-count-label" className="text-sm font-medium">
        期數
      </h3>
      {/* 期數用加減鈕，不叫出系統鍵盤蓋住金額鍵盤 */}
      <div className="flex items-center gap-2 text-sm">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="期數減一"
          disabled={count <= INSTALLMENT_COUNT_MIN}
          onClick={() => onCount(Math.max(INSTALLMENT_COUNT_MIN, count - 1))}
        >
          <Minus />
        </Button>
        <span className="w-8 text-center font-medium tabular-nums" aria-live="polite">
          {count}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="期數加一"
          disabled={count >= INSTALLMENT_COUNT_MAX}
          onClick={() => onCount(Math.min(INSTALLMENT_COUNT_MAX, count + 1))}
        >
          <Plus />
        </Button>
        <span>期，每月一期</span>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="常用期數">
        {[3, 6, 12, 24].map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={count === n}
            onClick={() => onCount(n)}
            className="h-8 rounded-full border px-3 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-medium"
          >
            {n} 期
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
        {parts ? (
          <>
            每期 <Money amount={parts[0]} currency={currency} />
            {parts[count - 1] !== parts[0] && (
              <>
                ，最後一期 <Money amount={parts[count - 1]} currency={currency} />
              </>
            )}
          </>
        ) : (
          "輸入總額後顯示每期金額"
        )}
        ・{dates[0].replaceAll("-", "/")} 到 {dates[count - 1].replaceAll("-", "/")}
      </p>
    </section>
  );
}
