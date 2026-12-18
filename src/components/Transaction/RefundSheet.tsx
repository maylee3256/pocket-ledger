"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import {
  BottomSheet,
  BottomSheetBody,
  BottomSheetFooter,
} from "@/components/BottomSheet/BottomSheet";
import { CategoryBadge } from "@/components/Category/CategoryBadge";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Money } from "@/components/Money/Money";
import { useToast } from "@/components/Toast/ToastProvider";
import { Button } from "@/libs/design-system/components/button";
import { Input } from "@/libs/design-system/components/input";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import { useAmountFormatter } from "@/project-library/contexts/HideAmountsProvider";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { allowsDecimal, amountToInput } from "@/project-library/dataTransfer/amountInput";
import { transactionColor } from "@/project-library/dataTransfer/categoryColors";
import { describeTransaction } from "@/project-library/dataTransfer/dailyGroups";
import {
  draftFromRefund,
  newRefundDraft,
  refundableAmount,
  refundAccountOptions,
  refundedAmount,
  refundFromDraft,
  type RefundDraft,
  type RefundDraftErrors,
} from "@/project-library/dataTransfer/refunds";
import { TRANSACTION_NOTE_MAX_LENGTH } from "@/project-library/dataTransfer/transactions";
import type { Account, Category, Project, Transaction } from "@/project-library/interface/ledger";
import { useDeleteTransaction } from "./TransactionDeletionProvider";

/**
 * T12「記退款」：對一筆支出記退款，或修改、刪除既有退款。獨立的底部表單，不經過記帳表單
 * （記帳表單的分類、類型規則不適用退款：退款是收入，但分類跟著原支出）。
 * 入口：修改支出時表單裡的 RefundButton；列表點一筆退款（DailyTransactionList）。
 *
 * 金額用系統數字鍵盤（inputMode decimal），可輸入算式以外的一般金額；預設是剩下可退的全額。
 * 規則（累計不超過原金額、同幣別、日期不早於原支出）都在 dataTransfer/refunds.ts。
 */
export function RefundSheet({
  open,
  onOpenChange,
  original,
  refund,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 新增時必填；修改時可省略，從資料庫找 refund.refundOfId */
  original?: Transaction;
  /** 修改既有退款 */
  refund?: Transaction;
}) {
  const deleteTransaction = useDeleteTransaction();
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={refund ? "修改退款" : "記退款"}
      description="輸入退款金額、退回的帳戶與日期"
      headerActions={
        refund && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              onOpenChange(false);
              void deleteTransaction(refund);
            }}
            aria-label="刪除這筆退款"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 aria-hidden />
            刪除
          </Button>
        )
      }
      onOpenAutoFocus={(e) => e.preventDefault()}
    >
      {/* 每次開啟重新讀資料、重設草稿（BottomSheet 關閉後會卸載內容） */}
      <RefundEditor original={original} refund={refund} onSaved={() => onOpenChange(false)} />
    </BottomSheet>
  );
}

interface Loaded {
  accounts: Account[];
  categories: Category[];
  projects: Project[];
  transactions: Transaction[];
  original?: Transaction;
}

function RefundEditor({
  original: givenOriginal,
  refund,
  onSaved,
}: {
  original?: Transaction;
  refund?: Transaction;
  onSaved: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const { show: showToast } = useToast();
  const formatForDisplay = useAmountFormatter();
  const [loaded, setLoaded] = useState<Loaded>();
  const [draft, setDraft] = useState<RefundDraft>();
  const [errors, setErrors] = useState<RefundDraftErrors>({});
  const [saving, setSaving] = useState(false);
  // 新增時的 id 固定下來：驗證失敗再按一次、或連按兩次都只會寫同一筆
  const [newBase] = useState(() => ({ id: crypto.randomUUID(), createdAt: Date.now() }));

  useEffect(() => {
    let cancelled = false;
    // 從資料庫重讀：還能退多少要看最新的退款，不用畫面上可能過時的資料
    Promise.all([
      source.listAccounts(),
      source.listCategories(),
      source.listProjects(),
      source.listTransactions(),
    ])
      .then(([accounts, categories, projects, transactions]) => {
        if (cancelled) return;
        const originalId = givenOriginal?.id ?? refund?.refundOfId;
        const original = transactions.find((t) => t.id === originalId);
        setLoaded({ accounts, categories, projects, transactions, original });
        if (original) {
          setDraft(
            refund
              ? draftFromRefund(refund, accounts)
              : newRefundDraft(original, transactions, accounts),
          );
        }
      })
      .catch((e: unknown) => console.error("讀取退款資料失敗", e));
    return () => {
      cancelled = true;
    };
    // 只在開啟時讀一次；存檔後表單就關了
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!loaded) {
    return <p className="p-8 text-center text-sm text-muted-foreground">讀取中…</p>;
  }
  const { original, accounts, categories, projects, transactions } = loaded;
  if (!original || !draft) {
    return (
      <BottomSheetBody>
        <p className="py-8 text-center text-sm text-muted-foreground">
          找不到原本的支出（可能已刪除），這筆退款只能刪除。
        </p>
      </BottomSheetBody>
    );
  }

  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const categoriesById = new Map(categories.map((c) => [c.id, c]));
  const projectsById = new Map(projects.map((c) => [c.id, c]));
  const d = describeTransaction(original, accountsById, categoriesById, projectsById);
  const currency = d.currency ?? appConfig.defaultCurrency;
  const refunded = refundedAmount(original.id, transactions, refund?.id);
  const remaining = refundableAmount(original, transactions, refund?.id);
  const accountOptions = refundAccountOptions(accounts, currency, refund?.accountId);
  const update = (patch: Partial<RefundDraft>) => setDraft({ ...draft, ...patch });

  async function handleSubmit() {
    if (saving || !original || !draft) return;
    const result = refundFromDraft(draft, {
      original,
      accounts,
      transactions,
      base: refund ?? newBase,
      primaryCurrency: appConfig.defaultCurrency,
    });
    if (result.errors) {
      setErrors(result.errors);
      return;
    }
    setSaving(true);
    try {
      await source.saveTransactions([result.transaction]);
      notifyChanged();
      onSaved();
      showToast({
        message: `${refund ? "已更新" : "已記錄"}退款 ${formatForDisplay(result.transaction.amount, currency)}`,
      });
    } catch (e) {
      setSaving(false);
      setErrors({ original: `儲存失敗：${e instanceof Error ? e.message : String(e)}` });
    }
  }

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        // 從記帳表單裡開啟時，這張表單雖然 portal 到 body，React 事件仍沿元件樹冒泡到外層的記帳表單，
        // 不擋下會連原支出一起送出
        e.stopPropagation();
        void handleSubmit();
      }}
    >
      <BottomSheetBody className="space-y-4">
        <section
          aria-label="原支出"
          className="flex items-center gap-3 rounded-xl border bg-card p-3"
        >
          <CategoryBadge
            color={transactionColor(original, accountsById, categoriesById)}
            className="size-9"
          >
            <CategoryIcon name={d.icon} className="size-4" />
          </CategoryBadge>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">
              {d.title}
              {original.note ? `・${original.note}` : ""}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {original.date.replaceAll("-", "/")}・{d.accountLabel}
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end text-xs text-muted-foreground">
            <Money
              amount={original.amount}
              currency={currency}
              tone="expense"
              className="text-sm font-medium text-foreground"
            />
            {refunded > 0 && (
              <span>
                已退 <Money amount={refunded} currency={currency} />
              </span>
            )}
          </span>
        </section>

        <Field label="退款金額" error={errors.amount}>
          {(id) => (
            <div className="flex gap-2">
              <Input
                id={id}
                value={draft.amountInput}
                onChange={(e) => update({ amountInput: e.target.value.replace(/[^\d.]/g, "") })}
                inputMode={allowsDecimal(currency) ? "decimal" : "numeric"}
                autoComplete="off"
                enterKeyHint="done"
                className="h-10 min-w-0 flex-1 text-base tabular-nums"
              />
              <Button
                type="button"
                variant="outline"
                className="h-10"
                disabled={remaining === 0}
                onClick={() => update({ amountInput: amountToInput(remaining, currency) })}
              >
                全額
              </Button>
            </div>
          )}
        </Field>
        <p className="-mt-2 text-xs text-muted-foreground">
          最多可退 <Money amount={remaining} currency={currency} />
          {currency !== appConfig.defaultCurrency && original.rate
            ? `，沿用原支出匯率 ${original.rate}`
            : ""}
        </p>

        <div className="grid grid-cols-2 gap-3">
          <Field label="退回帳戶" error={errors.accountId}>
            {(id) => (
              <select
                id={id}
                value={draft.accountId}
                onChange={(e) => update({ accountId: e.target.value })}
                className="h-10 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
              >
                {accountOptions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.archived ? "（已封存）" : ""}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="日期" error={errors.date}>
            {(id) => (
              <Input
                id={id}
                type="date"
                value={draft.date}
                min={original.date}
                onChange={(e) => update({ date: e.target.value || draft.date })}
                required
                className="h-10 text-base"
              />
            )}
          </Field>
        </div>

        <Field label="備註" error={errors.note}>
          {(id) => (
            <Input
              id={id}
              value={draft.note}
              onChange={(e) => update({ note: e.target.value })}
              placeholder="選填，例如退貨原因"
              maxLength={TRANSACTION_NOTE_MAX_LENGTH}
              enterKeyHint="done"
              autoComplete="off"
              className="h-10 text-base"
            />
          )}
        </Field>
        <p className="text-xs text-muted-foreground">
          退款記成收入、計入帳戶餘額；報表從「{d.title}」的支出扣掉，算在退款當天。
        </p>
      </BottomSheetBody>
      <BottomSheetFooter>
        {(errors.original || errors.time) && (
          <p role="alert" className="pb-2 text-center text-xs text-destructive">
            {errors.original ?? errors.time}
          </p>
        )}
        <Button type="submit" size="lg" className="h-11 w-full" disabled={saving}>
          {refund ? "儲存" : "記退款"}
        </Button>
      </BottomSheetFooter>
    </form>
  );
}

function Field({
  label,
  error,
  className,
  children,
}: {
  label: string;
  error?: string;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {children(id)}
      {error && <p className="-mt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}
