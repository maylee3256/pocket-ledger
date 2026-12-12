"use client";

import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { BottomSheetBody, BottomSheetFooter } from "@/components/BottomSheet/BottomSheet";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Button } from "@/libs/design-system/components/button";
import { Input } from "@/libs/design-system/components/input";
import { cn } from "@/libs/shared-library/utils";
import {
  allowsDecimal,
  amountEvaluationMessage,
  amountToInput,
  applyAmountKey,
  displayAmountInput,
  evaluateAmountInput,
  hasAmountOperator,
  normalizeAmountInput,
} from "@/project-library/dataTransfer/amountInput";
import {
  categoryKindOf,
  changeDraftType,
  draftFromTransaction,
  newTransactionDraft,
  TRANSACTION_NOTE_MAX_LENGTH,
  TRANSACTION_TYPE_OPTIONS,
  transactionAccountOptions,
  transactionCategoryOptions,
  transactionFromDraft,
  type TransactionDraft,
  type TransactionDraftErrors,
} from "@/project-library/dataTransfer/transactions";
import type {
  Account,
  Category,
  ID,
  Transaction,
  TransactionType,
} from "@/project-library/interface/ledger";
import { AmountKeypad, calculatorKeypadLayout, type KeypadKey } from "./AmountKeypad";

const NO_KEYS: ReadonlySet<KeypadKey> = new Set();
const NO_DECIMAL: ReadonlySet<KeypadKey> = new Set(["."]);
const SAVING: ReadonlySet<KeypadKey> = new Set(["confirm"]);

/**
 * 記帳表單內容（放在 BottomSheet 裡）。transaction 有值是修改（L04 接上入口即可），
 * 原本的帳戶、分類即使已封存也會出現在選單。驗證與轉換都在 dataTransfer/transactions.ts。
 */
export function TransactionForm({
  accounts,
  categories,
  transaction,
  initialType,
  preferredAccountId,
  onSubmit,
}: {
  accounts: readonly Account[];
  categories: readonly Category[];
  transaction?: Transaction;
  initialType?: TransactionType;
  /** 新增時優先選的帳戶（例如上一次用的），不可選時改用第一個 */
  preferredAccountId?: ID;
  onSubmit: (transaction: Transaction) => Promise<void>;
}) {
  const [draft, setDraft] = useState<TransactionDraft>(() =>
    transaction
      ? draftFromTransaction(transaction, accounts)
      : newTransactionDraft(accounts, { type: initialType, preferredAccountId }),
  );
  const [errors, setErrors] = useState<TransactionDraftErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  // 備註輸入時系統鍵盤會出現，收起自訂鍵盤騰出空間
  const [editingText, setEditingText] = useState(false);
  // 新增的 id 與建立時間在開表單時就決定，連按兩次確認也只會寫同一筆
  const [newBase] = useState(() => ({ id: crypto.randomUUID(), createdAt: Date.now() }));

  const accountOptions = useMemo(
    () => transactionAccountOptions(accounts, [transaction?.accountId, transaction?.toAccountId]),
    [accounts, transaction],
  );
  const kind = categoryKindOf(draft.type);
  const categoryTree = useMemo(
    () => (kind ? transactionCategoryOptions(categories, kind, transaction?.categoryId) : []),
    [categories, kind, transaction],
  );

  const account = accounts.find((a) => a.id === draft.accountId);
  const currency = account?.currency ?? "TWD";
  const isTransfer = draft.type === "transfer";
  const pendingExpression = hasAmountOperator(draft.amountInput);

  function update(patch: Partial<TransactionDraft>) {
    setDraft((d) => ({ ...d, ...patch }));
    // 改了哪個欄位就清掉那個欄位的錯誤，其他錯誤留著
    setErrors((e) => {
      const next = { ...e };
      for (const key of Object.keys(patch)) {
        delete next[(key === "amountInput" ? "amount" : key) as keyof TransactionDraftErrors];
      }
      return next;
    });
  }

  function selectAccount(field: "accountId" | "toAccountId", id: ID) {
    if (field === "toAccountId") return update({ toAccountId: id });
    const next = accounts.find((a) => a.id === id);
    const patch: Partial<TransactionDraft> = { accountId: id };
    // 幣別變了就截掉新幣別不允許的小數，避免畫面上的數字存不進去
    if (next) patch.amountInput = normalizeAmountInput(draft.amountInput, next.currency);
    // 轉出改成跟轉入一樣時，把轉入換成原本的轉出（等於互換）
    if (isTransfer && id === draft.toAccountId) patch.toAccountId = draft.accountId;
    update(patch);
  }

  async function save() {
    if (saving) return;
    const result = transactionFromDraft(draft, {
      accounts,
      categories,
      base: transaction ?? newBase,
    });
    if (result.errors) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    setSaveError(undefined);
    try {
      await onSubmit(result.transaction);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "儲存失敗");
      setSaving(false);
    }
  }

  function handleKey(key: KeypadKey) {
    if (key !== "confirm") {
      return update({ amountInput: applyAmountKey(draft.amountInput, key, currency) });
    }
    if (!hasAmountOperator(draft.amountInput)) return void save();
    // 算式：確認鍵（＝）先算出結果放回金額欄，讓使用者看到捨入後的金額，再按一次才存檔
    const result = evaluateAmountInput(draft.amountInput, currency);
    if (result.error) {
      setErrors((e) => ({ ...e, amount: amountEvaluationMessage(result.error, currency) }));
      return;
    }
    update({ amountInput: amountToInput(result.amount, currency) });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void save();
  }

  if (accountOptions.length === 0) {
    return (
      <BottomSheetBody>
        <p className="py-8 text-center text-sm text-muted-foreground">
          沒有可用的帳戶。請先到「帳戶」頁新增或取消封存一個帳戶。
        </p>
      </BottomSheetBody>
    );
  }

  const selectedCategory = categories.find((c) => c.id === draft.categoryId);
  const selectedRootId = selectedCategory?.parentId ?? selectedCategory?.id;
  const selectedNode = categoryTree.find((n) => n.category.id === selectedRootId);
  const summaryErrors = [errors.amount, errors.accountId, errors.toAccountId, errors.categoryId]
    .concat(errors.date, errors.time, errors.note, saveError)
    .filter(Boolean);

  return (
    <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <BottomSheetBody className="space-y-4">
        <div
          role="radiogroup"
          aria-label="類型"
          className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
        >
          {TRANSACTION_TYPE_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={draft.type === o.value}
              onClick={() => {
                setDraft((d) => changeDraftType(d, o.value, accounts, categories));
                setErrors({});
              }}
              className="h-9 rounded-md text-sm font-medium text-muted-foreground transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm"
            >
              {o.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            // 點金額回到自訂鍵盤：收起系統鍵盤
            (document.activeElement as HTMLElement | null)?.blur();
            setEditingText(false);
          }}
          aria-label={`金額 ${displayAmountInput(draft.amountInput)} ${currency}，點一下用數字鍵盤輸入`}
          className={cn(
            "flex w-full items-baseline justify-end gap-2 rounded-lg border-2 border-transparent px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            !editingText && "border-primary/40",
            errors.amount && "border-destructive/60",
          )}
        >
          <span className="text-sm text-muted-foreground">{currency}</span>
          <span
            className={cn(
              // 算式比單一金額長，字級縮小；太長時從左邊截掉，保留正在輸入的結尾
              // （外層 rtl 讓省略號出現在左邊，內層 bdi 維持算式由左到右的順序）
              "min-w-0 truncate font-semibold tabular-nums [direction:rtl]",
              pendingExpression ? "text-2xl" : "text-4xl",
              draft.amountInput === "" ? "text-muted-foreground" : "text-foreground",
            )}
          >
            <bdi dir="ltr">{displayAmountInput(draft.amountInput)}</bdi>
          </span>
        </button>
        <FieldError message={errors.amount} />

        {isTransfer ? (
          <>
            <AccountPicker
              label="轉出"
              accounts={accountOptions}
              value={draft.accountId}
              onChange={(id) => selectAccount("accountId", id)}
              error={errors.accountId}
            />
            <AccountPicker
              label="轉入"
              accounts={accountOptions}
              value={draft.toAccountId}
              disabledId={draft.accountId}
              onChange={(id) => selectAccount("toAccountId", id)}
              error={errors.toAccountId}
              hint={accountOptions.length < 2 ? "轉帳需要至少兩個帳戶" : undefined}
            />
          </>
        ) : (
          <AccountPicker
            label="帳戶"
            accounts={accountOptions}
            value={draft.accountId}
            onChange={(id) => selectAccount("accountId", id)}
            error={errors.accountId}
          />
        )}

        {kind && (
          <section aria-labelledby="tx-category-label" className="space-y-2">
            <h3 id="tx-category-label" className="text-sm font-medium">
              分類
            </h3>
            {categoryTree.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                沒有可用的{kind === "expense" ? "支出" : "收入"}分類，請先到「設定 → 分類」新增。
              </p>
            ) : (
              <div className="grid grid-cols-5 gap-x-1 gap-y-2">
                {categoryTree.map(({ category }) => (
                  <button
                    key={category.id}
                    type="button"
                    aria-pressed={selectedRootId === category.id}
                    onClick={() => update({ categoryId: category.id })}
                    className="group flex min-w-0 flex-col items-center gap-1 rounded-lg py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors group-aria-pressed:bg-primary group-aria-pressed:text-primary-foreground">
                      <CategoryIcon name={category.icon} className="size-5" />
                    </span>
                    <span className="w-full truncate text-center text-xs group-aria-pressed:font-medium">
                      {category.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {selectedNode && selectedNode.children.length > 0 && (
              // 第二層：選了主分類後才出現；選「全部」等於記在主分類
              <div
                role="group"
                aria-label={`${selectedNode.category.name}的子分類`}
                className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
              >
                <Chip
                  pressed={draft.categoryId === selectedNode.category.id}
                  onClick={() => update({ categoryId: selectedNode.category.id })}
                >
                  {selectedNode.category.name}
                </Chip>
                {selectedNode.children.map((child) => (
                  <Chip
                    key={child.id}
                    pressed={draft.categoryId === child.id}
                    onClick={() => update({ categoryId: child.id })}
                  >
                    <CategoryIcon name={child.icon} className="size-4" />
                    {child.name}
                  </Chip>
                ))}
              </div>
            )}
            <FieldError message={errors.categoryId} />
          </section>
        )}

        <div className="grid grid-cols-[auto_1fr] gap-2">
          <TextField label="日期" error={errors.date}>
            {(id) => (
              <Input
                id={id}
                type="date"
                value={draft.date}
                // iOS 的日期選擇器是滾輪，不會叫出鍵盤；清空時回到原值，避免存成空日期
                onChange={(e) => update({ date: e.target.value || draft.date })}
                required
                className="h-10 w-[9.5rem] text-base"
              />
            )}
          </TextField>
          <TextField label="時間" error={errors.time}>
            {(id) => (
              <div className="flex gap-1">
                <Input
                  id={id}
                  type="time"
                  value={draft.time}
                  // 新增時預設現在時間；不想記時間可以按旁邊的 × 清空，存檔時就不帶 time
                  onChange={(e) => update({ time: e.target.value })}
                  className="h-10 min-w-0 flex-1 text-base"
                />
                {draft.time !== "" && (
                  <button
                    type="button"
                    aria-label="清除時間"
                    onClick={() => update({ time: "" })}
                    className="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                )}
              </div>
            )}
          </TextField>
          <TextField label="備註" error={errors.note} className="col-span-2">
            {(id) => (
              <Input
                id={id}
                value={draft.note}
                onChange={(e) => update({ note: e.target.value })}
                onFocus={() => setEditingText(true)}
                onBlur={() => setEditingText(false)}
                placeholder="選填"
                maxLength={TRANSACTION_NOTE_MAX_LENGTH}
                enterKeyHint="done"
                autoComplete="off"
                className="h-10 text-base"
              />
            )}
          </TextField>
        </div>
      </BottomSheetBody>

      <BottomSheetFooter>
        {summaryErrors.length > 0 && (
          <p role="alert" className="pb-2 text-center text-xs text-destructive">
            {summaryErrors[0]}
          </p>
        )}
        {editingText ? (
          <Button type="submit" size="lg" className="h-11 w-full" disabled={saving}>
            儲存
          </Button>
        ) : (
          <AmountKeypad
            layout={calculatorKeypadLayout(pendingExpression)}
            onKey={handleKey}
            disabledKeys={saving ? SAVING : allowsDecimal(currency) ? NO_KEYS : NO_DECIMAL}
          />
        )}
      </BottomSheetFooter>
    </form>
  );
}

function AccountPicker({
  label,
  accounts,
  value,
  onChange,
  disabledId,
  error,
  hint,
}: {
  label: string;
  accounts: readonly Account[];
  value: ID | "";
  onChange: (id: ID) => void;
  disabledId?: ID | "";
  error?: string;
  hint?: string;
}) {
  const labelId = useId();
  return (
    <div className="space-y-2">
      <h3 id={labelId} className="text-sm font-medium">
        {label}
      </h3>
      <div
        role="group"
        aria-labelledby={labelId}
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
      >
        {accounts.map((a) => (
          <Chip
            key={a.id}
            pressed={value === a.id}
            disabled={disabledId === a.id}
            onClick={() => onChange(a.id)}
          >
            {a.name}
            {a.archived && <span className="text-xs text-muted-foreground">（已封存）</span>}
            <span className="text-xs text-muted-foreground">{a.currency}</span>
          </Chip>
        ))}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <FieldError message={error} />
    </div>
  );
}

function Chip({
  pressed,
  disabled,
  onClick,
  children,
}: {
  pressed: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-40 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-medium"
    >
      {children}
    </button>
  );
}

function TextField({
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
      <FieldError message={error} />
    </div>
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="-mt-2 text-xs text-destructive">{message}</p>;
}
