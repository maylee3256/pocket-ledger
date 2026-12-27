"use client";

import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";
import { BottomSheetBody, BottomSheetFooter } from "@/components/BottomSheet/BottomSheet";
import { CategoryPicker } from "@/components/Category/CategoryPicker";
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
import { ACCOUNT_TYPE_OPTIONS } from "@/project-library/dataTransfer/accounts";
import {
  debtCounterpartyOptions,
  debtDraftFromTransaction,
  debtEntryFromDraft,
  debtOverpayment,
  debtPaymentAccounts,
  debtSettleableAmount,
  debtSettlementDifference,
  debtTransferDelta,
  debtTransferParties,
  findUnassignedCounterparty,
  isUnassignedCounterparty,
  UNASSIGNED_COUNTERPARTY,
  type DebtAction,
  type DebtEntryErrors,
} from "@/project-library/dataTransfer/debts";
import { impliedRate, scaleByAmounts } from "@/project-library/dataTransfer/currency";
import {
  hasForeignFeeInput,
  newForeignSpendDraft,
  type ForeignSpendDraft,
} from "@/project-library/dataTransfer/foreignSpend";
import { Money } from "@/components/Money/Money";
import { draftFromPrefill } from "@/project-library/dataTransfer/transactionPrefill";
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
import { CopyTransactionButton } from "./CopyTransactionButton";
import { RefundButton } from "./RefundButton";
import { DebtFields, type DebtFormState } from "./DebtFields";

const NO_KEYS: ReadonlySet<KeypadKey> = new Set();
const NO_DECIMAL: ReadonlySet<KeypadKey> = new Set(["."]);
const SAVING: ReadonlySet<KeypadKey> = new Set(["confirm"]);

/** 存檔內容：交易本身，轉帳有手續費時再加一筆支出（T03），兩者要在同一次寫入 */
export type TransactionFormSubmission = Extract<
  TransactionFromDraftResult,
  { transaction: Transaction }
> & {
  /** X07 銷帳差額；跟 transaction 在同一次寫入 */
  settlement?: Transaction;
  /** 暫不指定對象時要先存的「未指定」對象（新建或解除封存） */
  counterparty?: Account;
};

/** 類型列上「應收應付」的值（X07）：表單自己的模式，存檔時是借還款的轉帳，不是 TransactionType */
const DEBT_MODE = "debt";
const NO_BALANCES: ReadonlyMap<ID, number> = new Map();

/**
 * 自訂鍵盤正在輸入哪個金額欄位；手續費與轉入金額（T13 跨幣別）只有轉帳有，
 * 原始金額與海外手續費（T16 外幣消費，在 draft.foreign 裡）只有主幣別帳戶的收支有
 */
type AmountField =
  "amountInput" | "feeInput" | "toAmountInput" | "originalAmountInput" | "foreignFeeInput";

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
  foreignCurrencies,
  recurring,
  debtBalances = NO_BALANCES,
  settlementTransaction,
  initialDebt,
  onSubmit,
}: {
  accounts: readonly Account[];
  categories: readonly Category[];
  transaction?: Transaction;
  feeTransaction?: Transaction;
  initialType?: TransactionType;
  /**
   * T10：新增時的初始值（複製一筆）；呼叫端先用 sanitizePrefill 拿掉封存的專案與已刪除的標籤。
   * 有 transaction（修改）時忽略。
   */
  prefill?: TransactionPrefill;
  /** 新增時優先選的帳戶（例如上一次用的），不可選時改用第一個 */
  preferredAccountId?: ID;
  /** T13 外幣 → 預設匯率（同幣別上一次用的，見 currency.ts 的 defaultRateFor） */
  rateDefaults?: ReadonlyMap<CurrencyCode, string>;
  /**
   * T16：主幣別帳戶記外幣消費時可選的幣別（foreignSpend.ts 的 foreignCurrencyOptions，不含主幣別）。
   * 省略就不提供（週期規則、分期不記外幣消費）。
   */
  foreignCurrencies?: readonly CurrencyCode[];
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
  /** X07：每個往來對象目前的未結金額（帳戶餘額）；應收應付模式顯示與銷帳用 */
  debtBalances?: ReadonlyMap<ID, number>;
  /** X07：修改借還款時原本的銷帳差額（findDebtSettlement） */
  settlementTransaction?: Transaction;
  /** X07：新增時直接開成應收應付模式，對象與動作預先選好（對象頁的按鈕） */
  initialDebt?: { counterpartyId: ID; action: DebtAction };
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
      const d = newTransactionDraft(accounts, {
        type: initialType,
        preferredAccountId,
        rateFor,
        primaryCurrency: PRIMARY_CURRENCY,
      });
      // X07 從對象頁開啟：帳戶要跟對象同幣別
      const counterparty = accounts.find((a) => a.id === initialDebt?.counterpartyId);
      const payable = counterparty ? debtPaymentAccounts(accounts, counterparty) : [];
      if (counterparty && !payable.some((a) => a.id === d.accountId)) {
        d.accountId = payable[0]?.id ?? "";
        d.rateInput =
          counterparty.currency === PRIMARY_CURRENCY ? "" : rateFor(counterparty.currency);
      }
      return d;
    }
    const d = draftFromTransaction(transaction, accounts, feeTransaction);
    // X07：借還款的金額、帳戶、備註用應收應付的規則還原（實收金額、一般帳戶、去掉動作名稱的備註）
    const debtDraft = debtDraftFromTransaction(transaction, accounts, settlementTransaction);
    if (debtDraft) {
      return {
        ...d,
        amountInput: debtDraft.amountInput,
        accountId: debtDraft.accountId,
        note: debtDraft.note,
        rateInput: debtDraft.rateInput ?? "",
        feeInput: "",
      };
    }
    // T13 之前記的外幣交易沒有匯率：帶入預設值讓使用者確認後補上（存檔一定要有匯率）
    const currency = accounts.find((a) => a.id === d.accountId)?.currency;
    if (d.rateInput === "" && currency && currency !== PRIMARY_CURRENCY) {
      d.rateInput = rateFor(currency);
    }
    return d;
  });
  // X07 應收應付模式：修改借還款，或從對象頁開啟時
  const editingDebt = useMemo(
    () => (transaction ? debtTransferParties(transaction, accounts) : undefined),
    [transaction, accounts],
  );
  const [debtMode, setDebtMode] = useState(() => !!editingDebt || (!transaction && !!initialDebt));
  const [debt, setDebt] = useState<DebtFormState>(() => {
    const restored = transaction
      ? debtDraftFromTransaction(transaction, accounts, settlementTransaction)
      : undefined;
    const id = restored?.counterpartyId ?? initialDebt?.counterpartyId ?? "";
    const selected = accounts.find((a) => a.id === id);
    return {
      action: restored?.action ?? initialDebt?.action ?? "lend",
      // 「未指定」對象在表單上就是「暫不指定」
      counterpartyId: selected && isUnassignedCounterparty(selected) ? UNASSIGNED_COUNTERPARTY : id,
      settle: restored?.settle ?? false,
      settlementCategoryId: restored?.settlementCategoryId ?? "",
    };
  });
  // 修改借入、還款的舊紀錄時，表單要列得出原本的動作
  const originalDebtAction = useMemo(
    () =>
      transaction
        ? debtDraftFromTransaction(transaction, accounts, settlementTransaction)?.action
        : undefined,
    [transaction, accounts, settlementTransaction],
  );
  const [debtErrors, setDebtErrors] = useState<DebtEntryErrors>({});
  // T16 外幣消費：鍵盤預設輸入原始金額
  const [activeField, setActiveField] = useState<AmountField>(() =>
    draft.foreign ? "originalAmountInput" : "amountInput",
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
  const kind = debtMode ? undefined : categoryKindOf(draft.type);
  const categoryTree = useMemo(
    () => (kind ? transactionCategoryOptions(categories, kind, transaction?.categoryId) : []),
    [categories, kind, transaction],
  );

  const account = accounts.find((a) => a.id === draft.accountId);
  const accountCurrency = account?.currency ?? PRIMARY_CURRENCY;
  const isTransfer = !debtMode && draft.type === "transfer";
  const toAccount = isTransfer ? accounts.find((a) => a.id === draft.toAccountId) : undefined;
  const crossCurrency = !!account && !!toAccount && toAccount.currency !== account.currency;
  const isForeign = accountCurrency !== PRIMARY_CURRENCY;
  // T16：主幣別帳戶的收支可以記外幣消費（應收應付、週期規則、分期不行）
  const foreignAllowed =
    !!foreignCurrencies && !debtMode && !isTransfer && !recurring && !!account && !isForeign;
  const foreign = foreignAllowed ? draft.foreign : undefined;
  // 欄位消失時（切離轉帳、離開外幣消費）鍵盤自動回到金額；外幣消費時回到原始金額
  const target: AmountField = foreign
    ? activeField === "amountInput" || activeField === "foreignFeeInput"
      ? activeField
      : "originalAmountInput"
    : isTransfer &&
        (activeField === "feeInput" || (activeField === "toAmountInput" && crossCurrency))
      ? activeField
      : "amountInput";
  const foreignFeeCurrency =
    foreign?.feeCurrency === "original" ? foreign.currency : PRIMARY_CURRENCY;
  // 鍵盤的小數位數依正在輸入的欄位：轉入金額用轉入帳戶幣別、原始金額用原始幣別，其他用帳戶幣別
  const currency =
    target === "toAmountInput" && toAccount
      ? toAccount.currency
      : target === "originalAmountInput" && foreign
        ? foreign.currency
        : target === "foreignFeeInput"
          ? foreignFeeCurrency
          : accountCurrency;
  // 外幣收支要匯率；外幣轉帳只有手續費要（轉帳本身不計入收支）
  // X07 應收應付
  const counterpartyOptions = useMemo(
    () => debtCounterpartyOptions(accounts, editingDebt?.counterparty.id),
    [accounts, editingDebt],
  );
  // 暫不指定：對象是帳戶幣別的「未指定」對象（還沒建過就是 undefined，未結金額當 0）
  const unassigned = debt.counterpartyId === UNASSIGNED_COUNTERPARTY;
  const counterparty = unassigned
    ? account && findUnassignedCounterparty(accounts, account.currency)
    : counterpartyOptions.find((a) => a.id === debt.counterpartyId);
  /** 對象的未結金額，不含正在修改的這一筆（銷帳要銷的是「這筆之外」的欠款） */
  const balanceOf = (id: ID) =>
    (debtBalances.get(id) ?? 0) -
    (transaction && editingDebt?.counterparty.id === id ? debtTransferDelta(transaction, id) : 0);
  const outstanding = counterparty ? balanceOf(counterparty.id) : 0;
  // 修改時原本的帳戶即使已封存也列出，表單才選得回原值
  const originalDebtAccount = editingDebt?.account;
  // 暫不指定時不限幣別
  const paymentCurrency = unassigned ? undefined : counterparty;
  const debtAccountOptions =
    unassigned || counterparty
      ? [
          ...debtPaymentAccounts(accounts, paymentCurrency),
          ...(originalDebtAccount?.archived &&
          (!paymentCurrency || originalDebtAccount.currency === paymentCurrency.currency)
            ? [originalDebtAccount]
            : []),
        ]
      : [];
  const debtAmount =
    debtMode && (counterparty || unassigned)
      ? evaluateAmountInput(draft.amountInput, counterparty?.currency ?? accountCurrency).amount
      : undefined;
  const owed = debtSettleableAmount(debt.action, outstanding);
  const settling =
    debtMode && debt.settle && (debt.action === "collect" || debt.action === "repay");
  const settlementDiff =
    settling && owed > 0 && debtAmount !== undefined
      ? debtSettlementDifference(debt.action, debtAmount, owed)
      : undefined;
  const overpayment = debtAmount ? debtOverpayment(debt.action, outstanding, debtAmount) : 0;

  // 外幣收支要匯率；外幣轉帳只有手續費要（轉帳本身不計入收支）；應收應付只有銷帳差額要
  const showRate =
    isForeign && (debtMode ? !!settlementDiff : !isTransfer || hasFeeInput(draft.feeInput));
  const pendingExpression = hasAmountOperator(inputOf(target));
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
    setDebtErrors((e) => {
      const next = { ...e };
      for (const key of Object.keys(patch)) {
        const errorKey =
          key === "amountInput"
            ? "amount"
            : key === "accountId"
              ? "account"
              : key === "rateInput"
                ? "rate"
                : key;
        delete next[errorKey as keyof DebtEntryErrors];
      }
      // 金額變了，銷帳差額的種類（收入／支出）可能跟著變
      if ("amountInput" in patch) delete next.settlementCategory;
      return next;
    });
  }

  /** 鍵盤欄位目前的輸入；外幣消費的欄位在 draft.foreign 裡 */
  function inputOf(field: AmountField): string {
    if (field === "originalAmountInput") return draft.foreign?.amountInput ?? "";
    if (field === "foreignFeeInput") return draft.foreign?.feeInput ?? "";
    return draft[field];
  }

  function setInputOf(field: AmountField, value: string) {
    if (field === "originalAmountInput") return updateForeign({ amountInput: value });
    if (field === "foreignFeeInput") return updateForeign({ feeInput: value });
    update({ [field]: value });
  }

  function updateForeign(patch: Partial<ForeignSpendDraft>) {
    setDraft((d) => (d.foreign ? { ...d, foreign: { ...d.foreign, ...patch } } : d));
    setErrors((e) => {
      const next = { ...e };
      if ("amountInput" in patch || "currency" in patch) delete next.originalAmount;
      if ("feeInput" in patch || "feeCurrency" in patch || "currency" in patch) {
        delete next.foreignFee;
      }
      return next;
    });
  }

  /**
   * T16 選幣別：選主幣別就回到一般記帳（台幣金額欄的值留在大金額欄）；
   * 第一次選外幣時，大金額欄已輸入的數字當成原始金額、台幣金額留空讓使用者輸入；
   * 換成另一個外幣時保留輸入，截掉新幣別不允許的小數。
   */
  function selectSpendCurrency(next: CurrencyCode) {
    if (next === PRIMARY_CURRENCY) {
      update({ foreign: undefined });
      setErrors((e) => ({ ...e, originalAmount: undefined, foreignFee: undefined }));
      setActiveField("amountInput");
      return;
    }
    if (draft.foreign) {
      const feeInput =
        draft.foreign.feeCurrency === "original"
          ? normalizeAmountInput(draft.foreign.feeInput, next)
          : draft.foreign.feeInput;
      updateForeign({
        currency: next,
        amountInput: normalizeAmountInput(draft.foreign.amountInput, next),
        feeInput,
      });
    } else {
      update({
        foreign: {
          ...newForeignSpendDraft(next),
          amountInput: normalizeAmountInput(draft.amountInput, next),
        },
        amountInput: "",
      });
    }
    setActiveField("originalAmountInput");
  }

  /** T16 手續費改用主幣別或原始幣別輸入：數字保留，截掉新幣別不允許的小數 */
  function selectForeignFeeCurrency(feeCurrency: ForeignSpendDraft["feeCurrency"]) {
    if (!draft.foreign) return;
    const next = feeCurrency === "original" ? draft.foreign.currency : PRIMARY_CURRENCY;
    updateForeign({ feeCurrency, feeInput: normalizeAmountInput(draft.foreign.feeInput, next) });
    setActiveField("foreignFeeInput");
  }

  function updateDebt(patch: Partial<DebtFormState>) {
    setDebt((d) => ({ ...d, ...patch }));
    setDebtErrors((e) => {
      const next = { ...e };
      if ("counterpartyId" in patch) delete next.counterparty;
      if ("action" in patch || "settle" in patch || "counterpartyId" in patch) {
        delete next.settle;
        delete next.settlementCategory;
      }
      if ("settlementCategoryId" in patch) delete next.settlementCategory;
      return next;
    });
    if (patch.counterpartyId) ensureDebtAccount(patch.counterpartyId);
  }

  /** 對象換了：目前的帳戶幣別不同（或不能用）就改選第一個可用的帳戶 */
  function ensureDebtAccount(counterpartyId: ID) {
    // 暫不指定：任何幣別的一般帳戶都可以
    const next =
      counterpartyId === UNASSIGNED_COUNTERPARTY
        ? undefined
        : accounts.find((a) => a.id === counterpartyId);
    if (!next && counterpartyId !== UNASSIGNED_COUNTERPARTY) return;
    const options = debtPaymentAccounts(accounts, next);
    const current = accounts.find((a) => a.id === draft.accountId);
    const usable =
      !!current &&
      (!next || current.currency === next.currency) &&
      (options.some((a) => a.id === current.id) || current.id === editingDebt?.account?.id);
    if (!usable) selectAccount("accountId", options[0]?.id ?? "");
  }

  function enterDebtMode() {
    setDebtMode(true);
    setErrors({});
    setDebtErrors({});
    // 之前選過的對象保留；沒選過預設暫不指定，避免沒注意就記到第一個對象
    const id = counterpartyOptions.some((a) => a.id === debt.counterpartyId)
      ? debt.counterpartyId
      : UNASSIGNED_COUNTERPARTY;
    if (id !== debt.counterpartyId) setDebt((d) => ({ ...d, counterpartyId: id }));
    ensureDebtAccount(id);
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
      // T16：外幣帳戶不記外幣消費，回到一般記帳（金額欄留著台幣金額，使用者會看到要改）
      if (next.currency !== PRIMARY_CURRENCY && draft.foreign) patch.foreign = undefined;
    }
    // 轉出改成跟轉入一樣時，把轉入換成原本的轉出（等於互換）
    if (isTransfer && id === draft.toAccountId) patch.toAccountId = draft.accountId;
    update(patch);
  }

  /** 存檔內容；有錯誤時顯示錯誤並回 undefined */
  function buildSubmission(): TransactionFormSubmission | undefined {
    if (debtMode) {
      const result = debtEntryFromDraft(
        {
          ...debt,
          accountId: draft.accountId,
          amountInput: draft.amountInput,
          date: draft.date,
          time: draft.time,
          note: draft.note,
          rateInput: draft.rateInput,
          projectId: draft.projectId,
          tagIds: draft.tagIds,
        },
        {
          accounts,
          categories,
          id: newBase.id,
          base: transaction,
          existingSettlement: settlementTransaction,
          outstanding,
          primaryCurrency: PRIMARY_CURRENCY,
        },
      );
      if (result.errors) {
        setDebtErrors(result.errors);
        return undefined;
      }
      setDebtErrors({});
      // 原本是有手續費的轉帳、改成借還款：手續費不再屬於它，一起刪掉
      if (feeTransaction) {
        return { ...result, deleteIds: [...result.deleteIds, feeTransaction.id] };
      }
      return result;
    }
    const result = transactionFromDraft(draft, {
      accounts,
      categories,
      base: transaction ?? newBase,
      existingFee: feeTransaction,
      primaryCurrency: PRIMARY_CURRENCY,
    });
    if (result.errors) {
      setErrors(result.errors);
      return undefined;
    }
    setErrors({});
    // 借還款改成別的類型：原本的銷帳差額不再成立，一起刪掉
    if (settlementTransaction) {
      return { ...result, deleteIds: [...result.deleteIds, settlementTransaction.id] };
    }
    return result;
  }

  async function save() {
    if (saving) return;
    const submission = buildSubmission();
    if (!submission) return;
    setSaving(true);
    setSaveError(undefined);
    try {
      await onSubmit(submission);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "儲存失敗");
      setSaving(false);
    }
  }

  function handleKey(key: KeypadKey) {
    const input = inputOf(target);
    if (key !== "confirm") return setInputOf(target, applyAmountKey(input, key, currency));
    if (!hasAmountOperator(input)) return void save();
    // 算式：確認鍵（＝）先算出結果放回該欄，讓使用者看到捨入後的金額，再按一次才存檔
    const result = evaluateAmountInput(input, currency);
    if (result.error) {
      const message = amountEvaluationMessage(result.error, currency);
      if (debtMode) return setDebtErrors((e) => ({ ...e, amount: message }));
      setErrors((e) =>
        target === "feeInput" || target === "foreignFeeInput"
          ? { ...e, [target === "feeInput" ? "fee" : "foreignFee"]: `手續費：${message}` }
          : target === "toAmountInput"
            ? { ...e, toAmount: `轉入金額：${message}` }
            : target === "originalAmountInput"
              ? { ...e, originalAmount: `${currency}金額：${message}` }
              : { ...e, amount: message },
      );
      return;
    }
    setInputOf(target, amountToInput(result.amount, currency));
  }

  /** 點金額或手續費欄：鍵盤改輸入該欄，並收起系統鍵盤 */
  function focusAmountField(field: AmountField) {
    (document.activeElement as HTMLElement | null)?.blur();
    setEditingText(false);
    setActiveField(field);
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

  // X07：週期規則與分期不能記借還款（存成範本的是一般交易）
  const typeOptions: readonly { value: TransactionType | typeof DEBT_MODE; label: string }[] = [
    ...TRANSACTION_TYPE_OPTIONS.filter((o) => !(recurring?.hideTransfer && o.value === "transfer")),
    ...(recurring ? [] : [{ value: DEBT_MODE, label: "應收應付" } as const]),
  ];
  const summaryErrors = (
    debtMode
      ? [debtErrors.amount, debtErrors.counterparty, debtErrors.account, debtErrors.settle]
          .concat(debtErrors.settlementCategory, debtErrors.rate, debtErrors.date)
          .concat(debtErrors.time, debtErrors.note)
      : [errors.originalAmount, errors.amount, errors.foreignFee, errors.accountId]
          .concat(errors.toAccountId, errors.toAmount)
          .concat(errors.categoryId, errors.rate, errors.fee, errors.feeCategoryId, errors.date)
          .concat(errors.time, errors.note)
  )
    .concat(saveError)
    .filter(Boolean);
  // 金額、日期、時間、備註、匯率兩種模式共用欄位，錯誤依模式取
  const fieldErrors = debtMode
    ? {
        amount: debtErrors.amount,
        date: debtErrors.date,
        time: debtErrors.time,
        note: debtErrors.note,
        rate: debtErrors.rate,
      }
    : errors;
  return (
    <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <BottomSheetBody className="space-y-4">
        <div
          role="radiogroup"
          aria-label="類型"
          className={cn(
            "grid gap-1 rounded-lg bg-muted p-1",
            typeOptions.length === 2
              ? "grid-cols-2"
              : typeOptions.length === 3
                ? "grid-cols-3"
                : "grid-cols-4",
          )}
        >
          {typeOptions.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={debtMode ? o.value === DEBT_MODE : draft.type === o.value}
              onClick={() => {
                const value = o.value;
                if (value === DEBT_MODE) return enterDebtMode();
                setDebtMode(false);
                setDraft((d) => changeDraftType(d, value, accounts, categories));
                setErrors({});
                setDebtErrors({});
              }}
              className="h-9 rounded-md text-sm font-medium text-muted-foreground transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm"
            >
              {o.label}
            </button>
          ))}
        </div>

        {(() => {
          // T16 外幣消費：大金額欄改成原始金額，台幣金額在下面的欄位
          const mainField: AmountField = foreign ? "originalAmountInput" : "amountInput";
          const mainCurrency = foreign ? foreign.currency : accountCurrency;
          const mainInput = inputOf(mainField);
          const mainError = foreign ? errors.originalAmount : fieldErrors.amount;
          return (
            <>
              <div
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg border-2 border-transparent px-3 py-2",
                  !editingText && target === mainField && "border-primary/40",
                  mainError && "border-destructive/60",
                )}
              >
                {foreignAllowed ? (
                  <SpendCurrencySelect
                    value={mainCurrency}
                    options={foreignCurrencies}
                    onChange={selectSpendCurrency}
                  />
                ) : (
                  <span className="text-sm text-muted-foreground">{accountCurrency}</span>
                )}
                <button
                  type="button"
                  onClick={() => focusAmountField(mainField)}
                  aria-label={`${foreign ? "原始金額" : "金額"} ${displayAmountInput(mainInput)} ${mainCurrency}，點一下用數字鍵盤輸入`}
                  className="flex min-w-0 flex-1 items-baseline justify-end rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span
                    className={cn(
                      // 算式比單一金額長，字級縮小；太長時從左邊截掉，保留正在輸入的結尾
                      // （外層 rtl 讓省略號出現在左邊，內層 bdi 維持算式由左到右的順序）
                      "min-w-0 truncate font-semibold tabular-nums [direction:rtl]",
                      target === mainField && pendingExpression ? "text-2xl" : "text-4xl",
                      mainInput === "" ? "text-muted-foreground" : "text-foreground",
                    )}
                  >
                    <bdi dir="ltr">{displayAmountInput(mainInput)}</bdi>
                  </span>
                </button>
              </div>
              <FieldError message={mainError} />
            </>
          );
        })()}

        {foreign && (
          <section aria-label="外幣消費" className="space-y-2">
            <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
              <span className="text-sm font-medium">{PRIMARY_CURRENCY} 金額</span>
              <div className="flex">
                <AmountFieldButton
                  label={`${PRIMARY_CURRENCY} 金額`}
                  currency={PRIMARY_CURRENCY}
                  input={draft.amountInput}
                  placeholder="必填"
                  active={!editingText && target === "amountInput"}
                  invalid={!!errors.amount}
                  onClick={() => focusAmountField("amountInput")}
                />
              </div>
              <span className="text-sm font-medium">手續費</span>
              <div className="flex gap-1">
                <AmountFieldButton
                  label="手續費"
                  currency={foreignFeeCurrency}
                  input={foreign.feeInput}
                  placeholder="選填"
                  active={!editingText && target === "foreignFeeInput"}
                  invalid={!!errors.foreignFee}
                  onClick={() => focusAmountField("foreignFeeInput")}
                />
                <div
                  role="radiogroup"
                  aria-label="手續費幣別"
                  className="grid shrink-0 grid-cols-2 gap-0.5 rounded-md bg-muted p-0.5"
                >
                  {(["primary", "original"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={foreign.feeCurrency === value}
                      onClick={() => selectForeignFeeCurrency(value)}
                      className="h-9 rounded px-2 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm"
                    >
                      {value === "primary" ? PRIMARY_CURRENCY : foreign.currency}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <FieldError message={errors.amount} />
            <FieldError message={errors.foreignFee} />
            <ForeignSpendHint foreign={foreign} amountInput={draft.amountInput} />
          </section>
        )}

        {debtMode ? (
          <DebtFields
            state={debt}
            onChange={updateDebt}
            counterparties={counterpartyOptions}
            counterparty={counterparty}
            outstanding={outstanding}
            balanceOf={balanceOf}
            accountField={
              <AccountPicker
                label={debt.action === "lend" || debt.action === "repay" ? "付款帳戶" : "收款帳戶"}
                accounts={debtAccountOptions}
                value={draft.accountId}
                onChange={(id) => selectAccount("accountId", id)}
                error={debtErrors.account}
                hint={
                  debtAccountOptions.length > 0
                    ? undefined
                    : paymentCurrency
                      ? `沒有 ${paymentCurrency.currency} 的帳戶`
                      : unassigned
                        ? "沒有可用的帳戶"
                        : undefined
                }
              />
            }
            owed={owed}
            difference={settlementDiff}
            overpayment={overpayment}
            categories={categories}
            keepSettlementCategoryId={settlementTransaction?.categoryId}
            keepAction={originalDebtAction}
            legacySettle={!!settlementTransaction}
            errors={debtErrors}
          />
        ) : isTransfer ? (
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
                  <CategoryPicker
                    tree={feeCategoryTree}
                    value={feeCategoryId}
                    onChange={(id) => update({ feeCategoryId: id })}
                    label="手續費的分類"
                  />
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
            label={debtMode ? "差額的匯率" : isTransfer ? "手續費的匯率" : "匯率"}
            currency={accountCurrency}
            primaryCurrency={PRIMARY_CURRENCY}
            value={draft.rateInput}
            onChange={(rateInput) => update({ rateInput })}
            amountInput={
              debtMode && settlementDiff
                ? amountToInput(settlementDiff.amount, accountCurrency)
                : isTransfer
                  ? draft.feeInput
                  : draft.amountInput
            }
            error={fieldErrors.rate}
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
              <CategoryPicker
                tree={categoryTree}
                value={draft.categoryId}
                onChange={(categoryId) => update({ categoryId })}
                label="分類"
              />
            )}
            <FieldError message={errors.categoryId} />
          </section>
        )}

        <div className="grid grid-cols-[auto_1fr] gap-2">
          <TextField label={recurring?.dateLabel ?? "日期"} error={fieldErrors.date}>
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
          <TextField label="時間" error={fieldErrors.time} className={recurring && "hidden"}>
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
          <TextField label="備註" error={fieldErrors.note} className="col-span-2">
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
        {!debtMode && (
          <>
            <CopyTransactionButton transaction={transaction} />
            <RefundButton transaction={transaction} />
          </>
        )}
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

/** T16：大金額欄左邊的幣別選單；選主幣別是一般記帳，選外幣是外幣消費 */
function SpendCurrencySelect({
  value,
  options,
  onChange,
}: {
  value: CurrencyCode;
  options: readonly CurrencyCode[];
  onChange: (currency: CurrencyCode) => void;
}) {
  const choices = [
    PRIMARY_CURRENCY,
    ...[...new Set([value, ...options])].filter((c) => c !== PRIMARY_CURRENCY),
  ];
  const foreign = value !== PRIMARY_CURRENCY;
  // 看得到的是一顆小膠囊「TWD ⌄」；上面疊一個透明的原生 select，點了照樣跳出系統選單（iOS 是滾輪）
  return (
    <span
      className={cn(
        "relative inline-flex h-7 shrink-0 items-center gap-0.5 rounded-full pr-1.5 pl-2.5 text-sm font-medium transition-colors focus-within:ring-3 focus-within:ring-ring/50",
        foreign ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
      )}
    >
      {value}
      <ChevronDown className="size-3.5" aria-hidden />
      <select
        aria-label="幣別"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        // 16px 以上 iOS Safari 才不會在點選時自動放大
        className="absolute inset-0 cursor-pointer appearance-none text-base opacity-0"
      >
        {choices.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </span>
  );
}

/**
 * T16：外幣消費的合計與隱含匯率，例如「合計 TWD 2,619（約 1 JPY = 0.215）」；
 * 手續費用外幣輸入時一併顯示換算成主幣別的金額。跟存檔同一套算法（foreignSpend.ts）。
 */
function ForeignSpendHint({
  foreign,
  amountInput,
}: {
  foreign: ForeignSpendDraft;
  amountInput: string;
}) {
  const consumption = evaluateAmountInput(amountInput, PRIMARY_CURRENCY).amount;
  const original = evaluateAmountInput(foreign.amountInput, foreign.currency).amount;
  if (consumption === undefined || original === undefined) {
    return (
      <p className="text-xs text-muted-foreground">
        {PRIMARY_CURRENCY} 金額照帳單填；刷卡當下可以先填估計的金額，對帳時再改。
      </p>
    );
  }
  const feeCurrency = foreign.feeCurrency === "original" ? foreign.currency : PRIMARY_CURRENCY;
  const feeAmount = hasForeignFeeInput(foreign.feeInput)
    ? evaluateAmountInput(foreign.feeInput, feeCurrency).amount
    : 0;
  const fee =
    feeAmount === undefined
      ? undefined
      : foreign.feeCurrency === "original"
        ? (scaleByAmounts(feeAmount, original, consumption) ?? undefined)
        : feeAmount;
  const rate = impliedRate(original, foreign.currency, consumption, PRIMARY_CURRENCY);
  return (
    <p className="text-xs text-muted-foreground" aria-live="polite">
      {fee !== undefined && (
        <>
          合計 <Money amount={consumption + fee} currency={PRIMARY_CURRENCY} flow="none" />
          {foreign.feeCurrency === "original" && fee > 0 && (
            <>
              （手續費約 <Money amount={fee} currency={PRIMARY_CURRENCY} flow="none" />）
            </>
          )}
        </>
      )}
      {rate &&
        `${fee !== undefined ? "・" : ""}約 1 ${foreign.currency} = ${rate} ${PRIMARY_CURRENCY}`}
    </p>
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

/** 帳戶下拉選單：只佔一行，選項依帳戶類型分組 */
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
  const id = useId();
  const groups = ACCOUNT_TYPE_OPTIONS.map((type) => ({
    ...type,
    accounts: accounts.filter((a) => a.type === type.value),
  })).filter((group) => group.accounts.length > 0);
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        // 16px 以上 iOS Safari 才不會在點選時自動放大
        className="h-10 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
      >
        <option value="" disabled>
          請選擇帳戶
        </option>
        {groups.map((group) => (
          <optgroup key={group.value} label={group.label}>
            {group.accounts.map((a) => (
              <option key={a.id} value={a.id} disabled={disabledId === a.id}>
                {a.name}
                {a.archived ? "（已封存）" : ""}（{a.currency}）
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <FieldError message={error} />
    </div>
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
