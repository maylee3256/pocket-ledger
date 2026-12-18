"use client";

import Link from "next/link";
import { useId, type ReactNode } from "react";
import { CategoryBadge } from "@/components/Category/CategoryBadge";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Money } from "@/components/Money/Money";
import { cn } from "@/libs/shared-library/utils";
import { useAmountFormatter } from "@/project-library/contexts/HideAmountsProvider";
import { categoryColor } from "@/project-library/dataTransfer/categoryColors";
import {
  DEBT_ACTION_OPTIONS,
  DEBT_STATUS_LABELS,
  NEW_DEBT_ACTIONS,
  debtActionOption,
  debtStatus,
  type DebtAction,
  type DebtEntryErrors,
} from "@/project-library/dataTransfer/debts";
import { transactionCategoryOptions } from "@/project-library/dataTransfer/transactions";
import type { Account, Category, ID } from "@/project-library/interface/ledger";

/** 記帳表單「應收應付」模式的欄位狀態；金額、帳戶、日期、備註等沿用表單草稿 */
export interface DebtFormState {
  action: DebtAction;
  counterpartyId: ID | "";
  settle: boolean;
  settlementCategoryId: ID | "";
}

/**
 * 記帳表單的「應收應付」欄位（X07）：動作、對象、付款／收款帳戶；銷帳只在修改舊紀錄時出現（見 legacySettle）。
 * 規則都在 dataTransfer/debts.ts；這裡只顯示與收集輸入。帳戶選單由表單傳進來（accountField），
 * 跟其他類型用同一個元件。
 */
export function DebtFields({
  state,
  onChange,
  counterparties,
  outstanding,
  balanceOf,
  accountField,
  owed,
  difference,
  overpayment,
  categories,
  keepSettlementCategoryId,
  keepAction,
  legacySettle,
  errors,
}: {
  state: DebtFormState;
  onChange: (patch: Partial<DebtFormState>) => void;
  counterparties: readonly Account[];
  /** 選中對象的未結金額（不含正在修改的這一筆）：正＝對方欠我，負＝我欠對方 */
  outstanding: number;
  /** 對象選單顯示用的未結金額 */
  balanceOf: (id: ID) => number;
  accountField: ReactNode;
  /** 銷帳時要銷掉的欠款（正數）；0 代表不能銷帳 */
  owed: number;
  /** 銷帳差額；沒有差額或還沒輸入金額時 undefined */
  difference?: { type: "income" | "expense"; amount: number };
  /** 沒開銷帳時超收／超付的金額 */
  overpayment: number;
  categories: readonly Category[];
  keepSettlementCategoryId?: ID;
  /** 修改中紀錄原本的動作：借入、還款的舊紀錄才選得回原值 */
  keepAction?: DebtAction;
  /**
   * 修改的是舊的 X07 收款／還款（原本就有銷帳差額）才顯示銷帳開關。
   * 新的銷帳改在對象頁勾選紀錄（X08），表單不再提供。
   */
  legacySettle?: boolean;
  errors: DebtEntryErrors;
}) {
  const counterpartyId = useId();
  const formatForDisplay = useAmountFormatter();
  const counterparty = counterparties.find((a) => a.id === state.counterpartyId);
  const option = debtActionOption(state.action);
  const actionOptions = DEBT_ACTION_OPTIONS.filter(
    (o) => NEW_DEBT_ACTIONS.includes(o.value) || o.value === keepAction,
  );
  const canSettle = !!legacySettle && (state.action === "collect" || state.action === "repay");

  if (counterparties.length === 0) {
    return (
      <div className="space-y-2 rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
        <p>還沒有往來對象。先新增一個對象（例如公司、朋友），再回來記代墊或收款。</p>
        <Link href="/debts" className="font-medium text-primary underline-offset-4 hover:underline">
          到應收應付新增對象
        </Link>
      </div>
    );
  }

  return (
    <>
      <section aria-labelledby="tx-debt-action-label" className="space-y-2">
        <h3 id="tx-debt-action-label" className="text-sm font-medium">
          動作
        </h3>
        <div
          role="radiogroup"
          aria-labelledby="tx-debt-action-label"
          className="grid auto-cols-fr grid-flow-col gap-1"
        >
          {actionOptions.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={state.action === o.value}
              onClick={() => onChange({ action: o.value })}
              className="h-9 rounded-md border text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:border-primary aria-checked:bg-primary/10 aria-checked:font-medium"
            >
              {o.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{option.hint}</p>
      </section>

      <div className="space-y-2">
        <label htmlFor={counterpartyId} className="block text-sm font-medium">
          對象
        </label>
        <select
          id={counterpartyId}
          value={state.counterpartyId}
          onChange={(e) => onChange({ counterpartyId: e.target.value })}
          className="h-10 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
        >
          <option value="" disabled>
            請選擇對象
          </option>
          {counterparties.map((a) => {
            const balance = balanceOf(a.id);
            const status = debtStatus(balance);
            return (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.archived ? "（已封存）" : ""}・{DEBT_STATUS_LABELS[status]}
                {status === "settled" ? "" : ` ${formatForDisplay(Math.abs(balance), a.currency)}`}
              </option>
            );
          })}
        </select>
        {counterparty && (
          <p className="text-xs text-muted-foreground">
            目前{DEBT_STATUS_LABELS[debtStatus(outstanding)]}
            {outstanding !== 0 && (
              <>
                {" "}
                <Money amount={Math.abs(outstanding)} currency={counterparty.currency} />
              </>
            )}
          </p>
        )}
        <FieldError message={errors.counterparty} />
      </div>

      {accountField}

      {canSettle && (
        <section aria-labelledby="tx-debt-settle-label" className="space-y-2">
          <label className="flex items-center justify-between gap-3">
            <span id="tx-debt-settle-label" className="text-sm font-medium">
              銷帳（未結金額歸零）
            </span>
            <input
              type="checkbox"
              checked={state.settle}
              disabled={owed === 0 && !state.settle}
              onChange={(e) => onChange({ settle: e.target.checked })}
              className="size-5 accent-primary"
            />
          </label>
          {state.settle ? (
            <SettlementHint
              action={state.action}
              owed={owed}
              difference={difference}
              currency={counterparty?.currency}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              {owed === 0
                ? "目前沒有可銷的欠款"
                : "實收（實付）跟欠款不同時開啟，差額會另記一筆收入或支出"}
            </p>
          )}
          <FieldError message={errors.settle} />
          {state.settle && difference && (
            <SettlementCategoryChips
              categories={categories}
              kind={difference.type}
              keepId={keepSettlementCategoryId}
              value={state.settlementCategoryId}
              onChange={(id) => onChange({ settlementCategoryId: id })}
            />
          )}
          <FieldError message={errors.settlementCategory} />
        </section>
      )}

      {!state.settle && overpayment > 0 && counterparty && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          比未結金額多 <Money amount={overpayment} currency={counterparty.currency} />
          ，多的部分會變成反方向的欠款。若要抵銷，記好後到對象頁勾選紀錄「銷帳」，剩下的金額可記成收入或支出。
        </p>
      )}
    </>
  );
}

function SettlementHint({
  action,
  owed,
  difference,
  currency,
}: {
  action: DebtAction;
  owed: number;
  difference?: { type: "income" | "expense"; amount: number };
  currency?: string;
}) {
  const verb = action === "collect" ? "實收" : "實付";
  return (
    <p className="text-xs text-muted-foreground" aria-live="polite">
      金額請填{verb}。銷掉欠款 <Money amount={owed} currency={currency} />
      {difference ? (
        <>
          ，差額 <Money amount={difference.amount} currency={currency} /> 記為
          {difference.type === "income" ? "收入" : "支出"}，分類：
        </>
      ) : (
        "，沒有差額。"
      )}
    </p>
  );
}

export function SettlementCategoryChips({
  categories,
  kind,
  keepId,
  value,
  onChange,
}: {
  categories: readonly Category[];
  kind: "income" | "expense";
  keepId?: ID;
  value: ID | "";
  onChange: (id: ID) => void;
}) {
  const choices = transactionCategoryOptions(categories, kind, keepId).flatMap((node) => [
    { category: node.category, parent: undefined, label: node.category.name },
    ...node.children.map((c) => ({
      category: c,
      parent: node.category,
      label: `${node.category.name}・${c.name}`,
    })),
  ]);
  if (choices.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        沒有可用的{kind === "income" ? "收入" : "支出"}分類，請先到「設定 → 分類」新增。
      </p>
    );
  }
  return (
    <div
      role="group"
      aria-label="差額的分類"
      className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
    >
      {choices.map(({ category, parent, label }) => (
        <button
          key={category.id}
          type="button"
          aria-pressed={value === category.id}
          onClick={() => onChange(category.id)}
          className={cn(
            "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            "aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-medium",
          )}
        >
          <CategoryBadge color={categoryColor(category, parent)} className="size-5">
            <CategoryIcon name={category.icon ?? parent?.icon} className="size-3" />
          </CategoryBadge>
          {label}
        </button>
      ))}
    </div>
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="-mt-1 text-xs text-destructive">{message}</p>;
}
