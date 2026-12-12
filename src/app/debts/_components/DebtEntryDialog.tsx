"use client";

import { useState, type FormEvent } from "react";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/libs/design-system/components/dialog";
import { Input } from "@/libs/design-system/components/input";
import { cn } from "@/libs/shared-library/utils";
import { newId } from "@/libs/shared-library/newId";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { evaluateAmountInput } from "@/project-library/dataTransfer/amountInput";
import {
  DEBT_ACTION_OPTIONS,
  debtActionOption,
  debtEntryFromDraft,
  debtOverpayment,
  debtPaymentAccounts,
  type DebtAction,
  type DebtEntryDraft,
  type DebtEntryErrors,
} from "@/project-library/dataTransfer/debts";
import { currentTimeOfDay, todayISO } from "@/project-library/dataTransfer/transactions";
import type { Account } from "@/project-library/interface/ledger";

const fieldClass =
  "h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

/**
 * 記一筆借出／收款／借入／還款（X03）。存成「帳戶 ⇄ 對象」的轉帳（debtEntryFromDraft）；
 * 之後要改或刪，在對象頁的列表點那一筆，用一般的記帳表單處理。
 * 金額欄用系統鍵盤（inputMode decimal）就好：這裡不常用，不必套記帳表單的計算機鍵盤，但一樣接受算式。
 */
export function DebtEntryDialog({
  counterparty,
  accounts,
  outstanding,
  initialAction,
  onClose,
}: {
  counterparty: Account;
  accounts: readonly Account[];
  outstanding: number;
  initialAction: DebtAction;
  onClose: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const payable = debtPaymentAccounts(accounts, counterparty);
  const [draft, setDraft] = useState<DebtEntryDraft>(() => ({
    action: initialAction,
    counterpartyId: counterparty.id,
    accountId: payable[0]?.id ?? "",
    amountInput: "",
    date: todayISO(),
    time: currentTimeOfDay(),
    note: "",
  }));
  const [errors, setErrors] = useState<DebtEntryErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [id] = useState(newId);

  const update = <K extends keyof DebtEntryDraft>(key: K, value: DebtEntryDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const evaluated = evaluateAmountInput(draft.amountInput, counterparty.currency);
  const overpay = evaluated.amount
    ? debtOverpayment(draft.action, outstanding, evaluated.amount)
    : 0;
  const option = debtActionOption(draft.action);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const result = debtEntryFromDraft(draft, { accounts, id });
    if (result.errors) {
      setErrors(result.errors);
      return;
    }
    setBusy(true);
    setSaveError(null);
    try {
      await source.saveTransaction(result.transaction);
      notifyChanged();
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {counterparty.name}・{option.label}
          </DialogTitle>
          <DialogDescription>{option.hint}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div role="radiogroup" aria-label="動作" className="grid grid-cols-4 gap-1">
            {DEBT_ACTION_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={draft.action === o.value}
                onClick={() => update("action", o.value)}
                className={cn(
                  "h-9 rounded-md border text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  draft.action === o.value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "active:bg-accent",
                )}
              >
                {o.label}
              </button>
            ))}
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">金額（{counterparty.currency}）</span>
            <Input
              value={draft.amountInput}
              onChange={(e) => update("amountInput", e.target.value.replace(/[,\s]/g, ""))}
              inputMode="decimal"
              placeholder="0"
              className="h-10 text-base tabular-nums"
              aria-invalid={!!errors.amount}
              required
            />
            {errors.amount && <FieldError>{errors.amount}</FieldError>}
            {overpay > 0 && (
              <span className="block text-xs text-muted-foreground">
                超過未結金額 <Money amount={overpay} currency={counterparty.currency} />
                ，多出的部分會變成反方向的欠款。
              </span>
            )}
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">
              {option.direction === "out" ? "付款帳戶" : "收款帳戶"}
            </span>
            {payable.length === 0 ? (
              <span className="block text-sm text-destructive">
                沒有 {counterparty.currency} 的帳戶，請先到帳戶頁新增。
              </span>
            ) : (
              <select
                value={draft.accountId}
                onChange={(e) => update("accountId", e.target.value)}
                className={fieldClass}
              >
                {payable.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            )}
            {errors.account && <FieldError>{errors.account}</FieldError>}
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block min-w-0 space-y-1.5">
              <span className="text-sm font-medium">日期</span>
              <Input
                type="date"
                value={draft.date}
                onChange={(e) => update("date", e.target.value)}
                className="h-10 text-base"
                required
              />
              {errors.date && <FieldError>{errors.date}</FieldError>}
            </label>
            <label className="block min-w-0 space-y-1.5">
              <span className="text-sm font-medium">時間</span>
              <Input
                type="time"
                value={draft.time}
                onChange={(e) => update("time", e.target.value)}
                className="h-10 text-base"
              />
              {errors.time && <FieldError>{errors.time}</FieldError>}
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">備註</span>
            <Input
              value={draft.note}
              onChange={(e) => update("note", e.target.value)}
              placeholder="選填，例如：聚餐代墊"
              className="h-10 text-base"
            />
            {errors.note && <FieldError>{errors.note}</FieldError>}
          </label>

          {(errors.counterparty || saveError) && (
            <p role="alert" className="text-sm text-destructive">
              {errors.counterparty ?? saveError}
            </p>
          )}

          <Button
            type="submit"
            size="lg"
            className="h-10 w-full"
            disabled={busy || payable.length === 0}
          >
            儲存
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FieldError({ children }: { children: string }) {
  return <span className="block text-xs text-destructive">{children}</span>;
}
