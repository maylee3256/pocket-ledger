"use client";

import { categoryColor } from "@/project-library/dataTransfer/categoryColors";
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { BottomSheetBody, BottomSheetFooter } from "@/components/BottomSheet/BottomSheet";
import { CategoryBadge } from "@/components/Category/CategoryBadge";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Button } from "@/libs/design-system/components/button";
import { Input } from "@/libs/design-system/components/input";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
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
import { impliedRate } from "@/project-library/dataTransfer/currency";
import {
  draftFromPrefill,
  prefillFromDraft,
  suggestTemplateName,
} from "@/project-library/dataTransfer/transactionPrefill";
import {
  categoryKindOf,
  changeDraftType,
  draftFromTransaction,
  hasFeeInput,
  newTransactionDraft,
  resolveFeeCategoryId,
  TRANSACTION_NOTE_MAX_LENGTH,
  TRANSACTION_TYPE_OPTIONS,
  transactionAccountOptions,
  transactionCategoryOptions,
  transactionFromDraft,
  type TransactionDraft,
  type TransactionDraftErrors,
  type TransactionFromDraftResult,
} from "@/project-library/dataTransfer/transactions";
import type {
  Account,
  Category,
  CurrencyCode,
  ID,
  ISODate,
  Transaction,
  TransactionPrefill,
  TransactionType,
} from "@/project-library/interface/ledger";
import { AmountKeypad, calculatorKeypadLayout, type KeypadKey } from "./AmountKeypad";
import { ExchangeRateField } from "./ExchangeRateField";
import { ProjectPicker } from "./ProjectPicker";
import { TagPicker } from "./TagPicker";
import { TemplateBar } from "./TemplateBar";
import { CopyTransactionButton } from "./CopyTransactionButton";
import { RefundButton } from "./RefundButton";

const NO_KEYS: ReadonlySet<KeypadKey> = new Set();
const NO_DECIMAL: ReadonlySet<KeypadKey> = new Set(["."]);
const SAVING: ReadonlySet<KeypadKey> = new Set(["confirm"]);

/** 存檔內容：交易本身，轉帳有手續費時再加一筆支出（T03），兩者要在同一次寫入 */
export type TransactionFormSubmission = Extract<
  TransactionFromDraftResult,
  { transaction: Transaction }
>;

/** 自訂鍵盤正在輸入哪個金額欄位；手續費與轉入金額（T13 跨幣別）只有轉帳有 */
type AmountField = "amountInput" | "feeInput" | "toAmountInput";

const PRIMARY_CURRENCY = appConfig.defaultCurrency;
const NO_RATES: ReadonlyMap<CurrencyCode, string> = new Map();

/**
 * 記帳表單內容（放在 BottomSheet 裡）。transaction 有值是修改（L04 接上入口即可），
 * 原本的帳戶、分類即使已封存也會出現在選單。驗證與轉換都在 dataTransfer/transactions.ts。
 * 修改有手續費的轉帳時，feeTransaction 傳原本的手續費支出（findTransferFee）。
 */
export function TransactionForm({
  accounts,
  categories,
  transaction,
  feeTransaction,
  initialType,
  prefill,
  preferredAccountId,
  rateDefaults = NO_RATES,
  recurring,
  onSubmit,
}: {
  accounts: readonly Account[];
  categories: readonly Category[];
  transaction?: Transaction;
  feeTransaction?: Transaction;
  initialType?: TransactionType;
  /**
   * T09：新增時的初始值（範本、T10 複製一筆）；呼叫端先用 sanitizePrefill 拿掉封存的專案與已刪除的標籤。
   * 有 transaction（修改）時忽略。
   */
  prefill?: TransactionPrefill;
  /** 新增時優先選的帳戶（例如上一次用的），不可選時改用第一個 */
  preferredAccountId?: ID;
  /** T13 外幣 → 預設匯率（同幣別上一次用的，見 currency.ts 的 defaultRateFor） */
  rateDefaults?: ReadonlyMap<CurrencyCode, string>;
  /**
   * X01 週期規則的範本也用這張表單（app/recurring）：日期欄改名（下一次的日期）、隱藏時間（存範本時不帶），
   * 並在專案欄後面加上頻率等欄位。X02 分期（app/installments）也用這個模式：金額是總額、日期是第一期。
   * 省略就是一般記帳。
   */
  recurring?: {
    dateLabel: string;
    /** amountInput 是金額欄目前的輸入（可能是算式），currency 是帳戶幣別；X02 分期用來預覽每期金額 */
    extraFields: (
      date: ISODate,
      amount: { amountInput: string; currency: CurrencyCode },
    ) => ReactNode;
    /** X02 分期只能是收支：類型選單不列轉帳 */
    hideTransfer?: boolean;
  };
  onSubmit: (submission: TransactionFormSubmission) => Promise<void>;
}) {
  const rateFor = (c: CurrencyCode) => rateDefaults.get(c) ?? "";
  const fromPrefill = (p: TransactionPrefill) =>
    draftFromPrefill(p, accounts, categories, {
      preferredAccountId,
      rateFor,
      primaryCurrency: PRIMARY_CURRENCY,
    });
  const [draft, setDraft] = useState<TransactionDraft>(() => {
    if (!transaction && prefill) return fromPrefill(prefill);
    if (!transaction) {
      return newTransactionDraft(accounts, {
        type: initialType,
        preferredAccountId,
        rateFor,
        primaryCurrency: PRIMARY_CURRENCY,
      });
    }
    const d = draftFromTransaction(transaction, accounts, feeTransaction);
    // T13 之前記的外幣交易沒有匯率：帶入預設值讓使用者確認後補上（存檔一定要有匯率）
    const currency = accounts.find((a) => a.id === d.accountId)?.currency;
    if (d.rateInput === "" && currency && currency !== PRIMARY_CURRENCY) {
      d.rateInput = rateFor(currency);
    }
    return d;
  });
  const [activeField, setActiveField] = useState<AmountField>("amountInput");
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
  const accountCurrency = account?.currency ?? PRIMARY_CURRENCY;
  const isTransfer = draft.type === "transfer";
  const toAccount = isTransfer ? accounts.find((a) => a.id === draft.toAccountId) : undefined;
  const crossCurrency = !!account && !!toAccount && toAccount.currency !== account.currency;
  const isForeign = accountCurrency !== PRIMARY_CURRENCY;
  // 切離轉帳後手續費、轉入金額欄消失，鍵盤自動回到金額
  const target: AmountField =
    !isTransfer || (activeField === "toAmountInput" && !crossCurrency)
      ? "amountInput"
      : activeField;
  // 鍵盤的小數位數依正在輸入的欄位：轉入金額用轉入帳戶幣別，其他用轉出帳戶幣別
  const currency = target === "toAmountInput" && toAccount ? toAccount.currency : accountCurrency;
  // 外幣收支要匯率；外幣轉帳只有手續費要（轉帳本身不計入收支）
  const showRate = isForeign && (!isTransfer || hasFeeInput(draft.feeInput));
  const pendingExpression = hasAmountOperator(draft[target]);
  const feeCategoryTree = useMemo(
    () =>
      isTransfer
        ? transactionCategoryOptions(categories, "expense", feeTransaction?.categoryId)
        : [],
    [categories, isTransfer, feeTransaction],
  );
  const feeCategoryId = resolveFeeCategoryId(draft, categories);
  function update(patch: Partial<TransactionDraft>) {
    setDraft((d) => ({ ...d, ...patch }));
    // 改了哪個欄位就清掉那個欄位的錯誤，其他錯誤留著
    setErrors((e) => {
      const next = { ...e };
      for (const key of Object.keys(patch)) {
        const errorKey =
          key === "amountInput"
            ? "amount"
            : key === "feeInput"
              ? "fee"
              : key === "rateInput"
                ? "rate"
                : key === "toAmountInput"
                  ? "toAmount"
                  : key;
        delete next[errorKey as keyof TransactionDraftErrors];
      }
      return next;
    });
  }

  function selectAccount(field: "accountId" | "toAccountId", id: ID) {
    const next = accounts.find((a) => a.id === id);
    if (field === "toAccountId") {
      return update({
        toAccountId: id,
        toAmountInput: next ? normalizeAmountInput(draft.toAmountInput, next.currency) : "",
      });
    }
    const patch: Partial<TransactionDraft> = { accountId: id };
    // 幣別變了就截掉新幣別不允許的小數，避免畫面上的數字存不進去
    if (next) {
      patch.amountInput = normalizeAmountInput(draft.amountInput, next.currency);
      patch.feeInput = normalizeAmountInput(draft.feeInput, next.currency);
      // T13：匯率是跟幣別綁的，換到別的幣別就改帶該幣別的預設匯率
      if (next.currency !== accountCurrency) {
        patch.rateInput = next.currency === PRIMARY_CURRENCY ? "" : rateFor(next.currency);
      }
    }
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
      existingFee: feeTransaction,
      primaryCurrency: PRIMARY_CURRENCY,
    });
    if (result.errors) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    setSaveError(undefined);
    try {
      await onSubmit(result);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "儲存失敗");
      setSaving(false);
    }
  }

  function handleKey(key: KeypadKey) {
    const input = draft[target];
    if (key !== "confirm") return update({ [target]: applyAmountKey(input, key, currency) });
    if (!hasAmountOperator(input)) return void save();
    // 算式：確認鍵（＝）先算出結果放回該欄，讓使用者看到捨入後的金額，再按一次才存檔
    const result = evaluateAmountInput(input, currency);
    if (result.error) {
      const message = amountEvaluationMessage(result.error, currency);
      setErrors((e) =>
        target === "feeInput"
          ? { ...e, fee: `手續費：${message}` }
          : target === "toAmountInput"
            ? { ...e, toAmount: `轉入金額：${message}` }
            : { ...e, amount: message },
      );
      return;
    }
    update({ [target]: amountToInput(result.amount, currency) });
  }

  /** 點金額或手續費欄：鍵盤改輸入該欄，並收起系統鍵盤 */
  function focusAmountField(field: AmountField) {
    (document.activeElement as HTMLElement | null)?.blur();
    setEditingText(false);
    setActiveField(field);
  }

  /** T09 套用範本：整張草稿換成範本內容（日期今天、時間現在），之前填的不保留 */
  function applyTemplate(p: TransactionPrefill) {
    setDraft(fromPrefill(p));
    setErrors({});
    setSaveError(undefined);
    setActiveField("amountInput");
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
  const summaryErrors = [errors.amount, errors.accountId, errors.toAccountId, errors.toAmount]
    .concat(errors.categoryId, errors.rate, errors.fee, errors.feeCategoryId, errors.date)
    .concat(errors.time, errors.note, saveError)
    .filter(Boolean);
  // 手續費分類：目前選中的排第一個，不必在一長串裡找
  const feeCategoryChoices = feeCategoryTree
    .flatMap((node) => [
      { category: node.category, label: node.category.name },
      ...node.children.map((c) => ({ category: c, label: `${node.category.name}・${c.name}` })),
    ])
    .sort(
      (a, b) => Number(b.category.id === feeCategoryId) - Number(a.category.id === feeCategoryId),
    );

  return (
    <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <BottomSheetBody className="space-y-4">
        {!transaction && !recurring && (
          <TemplateBar
            onApply={applyTemplate}
            currentPrefill={() => prefillFromDraft(draft, accounts)}
            suggestName={(p) => suggestTemplateName(p, categories)}
            onTextFocus={() => setEditingText(true)}
            onTextBlur={() => setEditingText(false)}
          />
        )}
        <div
          role="radiogroup"
          aria-label="類型"
          className={cn(
            "grid gap-1 rounded-lg bg-muted p-1",
            recurring?.hideTransfer ? "grid-cols-2" : "grid-cols-3",
          )}
        >
          {TRANSACTION_TYPE_OPTIONS.filter(
            (o) => !(recurring?.hideTransfer && o.value === "transfer"),
          ).map((o) => (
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
          onClick={() => focusAmountField("amountInput")}
          aria-label={`金額 ${displayAmountInput(draft.amountInput)} ${accountCurrency}，點一下用數字鍵盤輸入`}
          className={cn(
            "flex w-full items-baseline justify-end gap-2 rounded-lg border-2 border-transparent px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            !editingText && target === "amountInput" && "border-primary/40",
            errors.amount && "border-destructive/60",
          )}
        >
          <span className="text-sm text-muted-foreground">{accountCurrency}</span>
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
            {crossCurrency && toAccount && (
              <section aria-labelledby="tx-to-amount-label" className="space-y-2">
                <h3 id="tx-to-amount-label" className="text-sm font-medium">
                  轉入金額（{toAccount.currency}）
                </h3>
                <div className="flex">
                  <AmountFieldButton
                    label="轉入金額"
                    currency={toAccount.currency}
                    input={draft.toAmountInput}
                    placeholder="必填"
                    active={!editingText && target === "toAmountInput"}
                    invalid={!!errors.toAmount}
                    onClick={() => focusAmountField("toAmountInput")}
                  />
                </div>
                <FieldError message={errors.toAmount} />
                <ImpliedRateHint
                  from={account}
                  fromInput={draft.amountInput}
                  to={toAccount}
                  toInput={draft.toAmountInput}
                />
              </section>
            )}
            <section aria-labelledby="tx-fee-label" className="space-y-2">
              <h3 id="tx-fee-label" className="text-sm font-medium">
                手續費
              </h3>
              <div className="flex gap-1">
                <AmountFieldButton
                  label="手續費"
                  currency={accountCurrency}
                  input={draft.feeInput}
                  placeholder="選填"
                  active={!editingText && target === "feeInput"}
                  invalid={!!errors.fee}
                  onClick={() => focusAmountField("feeInput")}
                />
                {draft.feeInput !== "" && (
                  <button
                    type="button"
                    aria-label="清除手續費"
                    onClick={() => {
                      update({ feeInput: "" });
                      setActiveField("amountInput");
                    }}
                    className="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                )}
              </div>
              <FieldError message={errors.fee} />
              {hasFeeInput(draft.feeInput) && (
                <>
                  <p className="text-xs text-muted-foreground">
                    另記一筆{account?.name ?? "轉出帳戶"}的支出，分類：
                  </p>
                  <div
                    role="group"
                    aria-label="手續費的分類"
                    className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
                  >
                    {feeCategoryChoices.map(({ category, label }) => (
                      <Chip
                        key={category.id}
                        pressed={feeCategoryId === category.id}
                        onClick={() => update({ feeCategoryId: category.id })}
                      >
                        <CategoryBadge color={categoryColor(category)} className="size-5">
                          <CategoryIcon name={category.icon} className="size-3" />
                        </CategoryBadge>
                        {label}
                      </Chip>
                    ))}
                  </div>
                  {!feeCategoryId && (
                    <p className="text-xs text-muted-foreground">
                      在「設定 → 分類」新增名為「手續費」的支出分類，之後會自動選它。
                    </p>
                  )}
                  <FieldError message={errors.feeCategoryId} />
                </>
              )}
            </section>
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

        {showRate && (
          <ExchangeRateField
            label={isTransfer ? "手續費的匯率" : "匯率"}
            currency={accountCurrency}
            primaryCurrency={PRIMARY_CURRENCY}
            value={draft.rateInput}
            onChange={(rateInput) => update({ rateInput })}
            amountInput={isTransfer ? draft.feeInput : draft.amountInput}
            error={errors.rate}
            onFocus={() => setEditingText(true)}
            onBlur={() => setEditingText(false)}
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
                    <CategoryBadge
                      color={categoryColor(category)}
                      className="size-10 ring-offset-2 ring-offset-background group-aria-pressed:ring-2 group-aria-pressed:ring-foreground"
                    >
                      <CategoryIcon name={category.icon} className="size-5" />
                    </CategoryBadge>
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
                    <CategoryBadge
                      color={categoryColor(child, selectedNode.category)}
                      className="size-5"
                    >
                      <CategoryIcon name={child.icon} className="size-3" />
                    </CategoryBadge>
                    {child.name}
                  </Chip>
                ))}
              </div>
            )}
            <FieldError message={errors.categoryId} />
          </section>
        )}

        <div className="grid grid-cols-[auto_1fr] gap-2">
          <TextField label={recurring?.dateLabel ?? "日期"} error={errors.date}>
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
          <TextField label="時間" error={errors.time} className={recurring && "hidden"}>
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
        <ProjectPicker
          value={draft.projectId ?? ""}
          date={draft.date}
          keepId={transaction?.projectId}
          onChange={(projectId) => update({ projectId })}
        />
        <TagPicker
          value={draft.tagIds ?? []}
          onChange={(tagIds) => update({ tagIds })}
          onTextFocus={() => setEditingText(true)}
          onTextBlur={() => setEditingText(false)}
        />
        <CopyTransactionButton transaction={transaction} />
        <RefundButton transaction={transaction} />
        {recurring?.extraFields(draft.date, {
          amountInput: draft.amountInput,
          currency: accountCurrency,
        })}
      </BottomSheetBody>

      <BottomSheetFooter>
        {summaryErrors.length > 0 && (
          <p role="alert" className="pb-2 text-center text-xs text-destructive">
            {summaryErrors[0]}
          </p>
        )}
        {editingText ? (
          <Button
            type="submit"
            size="lg"
            className="h-11 w-full"
            disabled={saving}
            // 這顆按鈕只在備註有焦點時存在；按下時若讓焦點離開輸入框，
            // onBlur 會先把按鈕換回數字鍵盤，click 就落空。擋掉預設的焦點轉移即可。
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
          >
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

/** 手續費、轉入金額這類次要金額欄：點了改由自訂鍵盤輸入 */
function AmountFieldButton({
  label,
  currency,
  input,
  placeholder,
  active,
  invalid,
  onClick,
}: {
  label: string;
  currency: CurrencyCode;
  input: string;
  placeholder: string;
  active: boolean;
  invalid: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label} ${input === "" ? "未填" : displayAmountInput(input)} ${currency}，點一下用數字鍵盤輸入`}
      className={cn(
        "flex h-10 min-w-0 flex-1 items-center justify-between gap-2 rounded-md border px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        active && "border-primary",
        invalid && "border-destructive/60",
      )}
    >
      <span className="text-xs text-muted-foreground">{currency}</span>
      <span
        className={cn(
          "min-w-0 truncate text-base tabular-nums [direction:rtl]",
          input === "" && "text-muted-foreground",
        )}
      >
        <bdi dir="ltr">{input === "" ? placeholder : displayAmountInput(input)}</bdi>
      </span>
    </button>
  );
}

/** 跨幣別轉帳：由兩邊金額算出隱含匯率給使用者核對，例如「1 USD ≈ 31.343284 TWD」 */
function ImpliedRateHint({
  from,
  fromInput,
  to,
  toInput,
}: {
  from: Account;
  fromInput: string;
  to: Account;
  toInput: string;
}) {
  const fromAmount = evaluateAmountInput(fromInput, from.currency).amount;
  const toAmount = evaluateAmountInput(toInput, to.currency).amount;
  // 以「1 外幣 = ? 主幣別」的方向顯示，跟匯率欄一致；兩邊都不是主幣別就用轉出 → 轉入
  const reversed = from.currency === PRIMARY_CURRENCY;
  const rate =
    fromAmount !== undefined && toAmount !== undefined
      ? reversed
        ? impliedRate(toAmount, to.currency, fromAmount, from.currency)
        : impliedRate(fromAmount, from.currency, toAmount, to.currency)
      : null;
  return (
    <p className="text-xs text-muted-foreground" aria-live="polite">
      {rate
        ? `約 1 ${reversed ? to.currency : from.currency} = ${rate} ${reversed ? from.currency : to.currency}`
        : `${from.name}扣 ${from.currency}、${to.name}收 ${to.currency}，兩邊各自記實際金額`}
    </p>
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
