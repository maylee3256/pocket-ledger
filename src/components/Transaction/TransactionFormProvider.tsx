"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Trash2 } from "lucide-react";
import { BottomSheet } from "@/components/BottomSheet/BottomSheet";
import { useToast } from "@/components/Toast/ToastProvider";
import { useAmountFormatter } from "@/project-library/contexts/HideAmountsProvider";
import { Button } from "@/libs/design-system/components/button";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { appConfig } from "@/project-library/config/appConfig";
import { defaultRateFor, latestRates } from "@/project-library/dataTransfer/currency";
import type { LedgerSource } from "@/project-library/fetcher/LedgerSource";
import { sanitizePrefill } from "@/project-library/dataTransfer/transactionPrefill";
import {
  findDebtSettlement,
  findTransferFee,
  transactionTypeLabel,
} from "@/project-library/dataTransfer/transactions";
import { isDebtAccount, isRegularAccount } from "@/project-library/dataTransfer/accounts";
import { foreignCurrencyOptions } from "@/project-library/dataTransfer/foreignSpend";
import { accountBalances } from "@/project-library/dataTransfer/balance";
import {
  debtActionOption,
  debtClearingAfterEdit,
  debtTransferParties,
  parseDebtEntryNote,
  type DebtAction,
} from "@/project-library/dataTransfer/debts";
import type {
  Account,
  Category,
  CurrencyCode,
  ID,
  Project,
  Tag,
  Transaction,
  TransactionPrefill,
  TransactionType,
} from "@/project-library/interface/ledger";
import { useDeleteTransaction } from "./TransactionDeletionProvider";
import { TransactionForm, type TransactionFormSubmission } from "./TransactionForm";

export interface OpenTransactionFormOptions {
  /** 修改既有交易（L04）；省略為新增 */
  transaction?: Transaction;
  /** 新增時預設的類型；有 prefill 時以 prefill.type 為準 */
  type?: TransactionType;
  /**
   * T09：用初始值開「新增」表單（範本、T10 複製一筆）。日期今天、時間現在、匯率用同幣別上一次的；
   * 封存的帳戶／分類／專案、已刪除的標籤會略過（規則見 dataTransfer/transactionPrefill.ts）。
   * 跟 transaction 同時給時忽略（修改優先）。建議用 useOpenNewTransaction()。
   */
  prefill?: TransactionPrefill;
  /**
   * X07：用「應收應付」模式開新增表單，對象與動作預先選好（對象頁的代墊、收款等按鈕）。
   * 跟 transaction 同時給時忽略。
   */
  debt?: { counterpartyId: ID; action: DebtAction };
}

const TransactionFormContext = createContext<
  ((options?: OpenTransactionFormOptions) => void) | null
>(null);

/** 頁面登記「目前在看的帳戶」（usePageAccountForNewTransaction） */
const PageAccountContext = createContext<((accountId: ID | undefined) => void) | null>(null);

interface FormState {
  key: number;
  options: OpenTransactionFormOptions;
  /** 修改轉帳時原本的手續費支出（T03）；查詢完成前 loading 為 true，表單先不顯示 */
  fee?: Transaction;
  /** 修改借還款時原本的銷帳差額（X07） */
  settlement?: Transaction;
  loading: boolean;
}

interface LedgerLists {
  accounts: Account[];
  categories: Category[];
  /** T13 外幣 → 記帳表單的預設匯率（同幣別上一次用的值） */
  rateDefaults: Map<CurrencyCode, string>;
  /** T09：帶入初始值前，拿掉封存的專案與已刪除的標籤（sanitizePrefill） */
  projects: Project[];
  tags: Tag[];
  /** X07：每個往來對象目前的未結金額（對象帳戶餘額）；沒有對象時是空的 */
  debtBalances: Map<ID, number>;
}

/** 只讀跟往來對象有關的交易（accountIds 查詢），沒有對象時不查 */
async function loadDebtBalances(
  source: LedgerSource,
  accounts: readonly Account[],
): Promise<Map<ID, number>> {
  const debtAccounts = accounts.filter(isDebtAccount);
  if (debtAccounts.length === 0) return new Map();
  const transactions = await source.listTransactions({
    accountIds: debtAccounts.map((a) => a.id),
  });
  return accountBalances(debtAccounts, transactions);
}

/**
 * 預設匯率從最近一筆交易取（不另存 localStorage）：換手機、還原備份後一樣記得，
 * 刪掉那筆交易就回到更早的一筆。沒有外幣帳戶時不讀交易，只用主幣別的人不多花查詢。
 */
async function loadRateDefaults(
  source: LedgerSource,
  accounts: readonly Account[],
): Promise<Map<CurrencyCode, string>> {
  const primary = appConfig.defaultCurrency;
  const foreign = [...new Set(accounts.map((a) => a.currency))].filter((c) => c !== primary);
  if (foreign.length === 0) return new Map();
  const latest = latestRates(await source.listTransactions(), accounts, primary);
  return new Map(
    foreign.map((c) => [c, defaultRateFor(c, latest, accounts)] as const).filter(([, r]) => r),
  );
}

/**
 * 記帳表單的唯一入口，掛在 AppShell，任何分頁都能用 useTransactionForm() 開啟。
 *
 * 開啟速度：帳戶與分類在 App 啟動時就先讀好，資料變更（revision）時重讀，
 * 按「＋」時不必等查詢，表單與鍵盤立即可用。
 *
 * 新增時的預設帳戶：所在頁面登記的帳戶（帳戶明細頁，usePageAccountForNewTransaction）優先，
 * 其次是上一次用的帳戶，都不能用時是第一個可選帳戶。
 */
export function TransactionFormProvider({ children }: { children: ReactNode }) {
  const { source, notifyChanged } = useLedgerSource();
  const revision = useLedgerRevision();
  const { show: showToast, dismiss: dismissToast } = useToast();
  const formatForDisplay = useAmountFormatter();
  const deleteTransaction = useDeleteTransaction();
  const [lists, setLists] = useState<LedgerLists>();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>({ key: 0, options: {}, loading: false });
  const formKey = useRef(0);
  // 下一筆預設沿用上一次的帳戶；只存在記憶體，重開 App 回到第一個帳戶
  const [lastAccountId, setLastAccountId] = useState<ID>();
  // T16：上一次外幣消費的幣別，排在幣別選單最前面；只存在記憶體（不為了它每次讀全部交易）
  const [lastForeignCurrency, setLastForeignCurrency] = useState<CurrencyCode>();
  // 帳戶明細頁登記的帳戶，在那頁按「＋」時優先於 lastAccountId；離開頁面就清掉
  const [pageAccountId, setPageAccountId] = useState<ID>();

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      source.listAccounts(),
      source.listCategories(),
      source.listProjects(),
      source.listTags(),
    ])
      .then(async ([accounts, categories, projects, tags]) => {
        const [rateDefaults, debtBalances] = await Promise.all([
          loadRateDefaults(source, accounts),
          loadDebtBalances(source, accounts),
        ]);
        if (!cancelled) {
          setLists({ accounts, categories, rateDefaults, projects, tags, debtBalances });
        }
      })
      .catch((e: unknown) => console.error("讀取帳戶與分類失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  const openForm = useCallback(
    (options: OpenTransactionFormOptions = {}) => {
      const editing = options.transaction;
      // 修改轉帳要找手續費與銷帳差額；修改銷帳差額要改開它所屬的收款／還款
      const needsLookup =
        editing?.type === "transfer" || editing?.settlementForTransferId !== undefined;
      // key 換新：每次開啟都是全新的草稿；也用來忽略已被下一次開啟取代的手續費查詢
      const key = ++formKey.current;
      setForm({ key, options, loading: needsLookup });
      setOpen(true);
      // 連記好幾筆時，上一筆的提示不要蓋在鍵盤上
      dismissToast();
      if (!editing || !needsLookup) return;
      // 只在修改時查一次全部交易
      source
        .listTransactions()
        .then((list) => {
          const parent = editing.settlementForTransferId
            ? list.find((t) => t.id === editing.settlementForTransferId && t.type === "transfer")
            : undefined;
          const transfer = parent ?? (editing.type === "transfer" ? editing : undefined);
          if (!transfer) return { options };
          return {
            options: parent ? { ...options, transaction: parent } : options,
            fee: findTransferFee(transfer.id, list),
            settlement: findDebtSettlement(transfer.id, list),
          };
        })
        .catch((e: unknown) => {
          console.error("讀取手續費失敗", e);
          return { options };
        })
        .then((found) => {
          setForm((f) => (f.key === key ? { ...f, ...found, loading: false } : f));
        });
    },
    [dismissToast, source],
  );

  const handleSubmit = useCallback(
    async (submission: TransactionFormSubmission) => {
      let { transaction: tx, deleteIds } = submission;
      const { fee, settlement } = submission;
      // 轉帳與手續費（或銷帳差額）、被清掉的舊手續費在同一次寫入，失敗時不會只存一半
      const extra = [fee, settlement].filter((t): t is Transaction => !!t);
      // X08：已銷帳的紀錄改到影響未結金額時，整組解除銷帳，跟這次修改同一次寫入
      const before = form.options.transaction;
      const released =
        before?.debtClearingId && lists
          ? debtClearingAfterEdit(before, tx, await source.listTransactions(), lists.accounts)
          : undefined;
      if (released) {
        tx = released.transaction;
        extra.push(...released.updated);
        deleteIds = [...deleteIds, ...released.deleteIds];
      }
      // 暫不指定對象：先存「未指定」對象帳戶（id 在開表單時就固定，重試只會覆蓋同一個）
      if (submission.counterparty) await source.saveAccount(submission.counterparty);
      await source.saveTransactions([tx, ...extra], { deleteIds });
      setLastAccountId(tx.accountId);
      if (tx.originalCurrency) setLastForeignCurrency(tx.originalCurrency);
      notifyChanged();
      setOpen(false);
      const currency = lists?.accounts.find((a) => a.id === tx.accountId)?.currency;
      const verb = form.options.transaction ? "已更新" : "已記錄";
      // 隱藏金額（S03）時 toast 也只顯示 $***
      const feeText = fee
        ? `（手續費 ${formatForDisplay(fee.amount, currency)}）`
        : settlement
          ? `（銷帳差額${settlement.type === "income" ? "收入" : "支出"} ${formatForDisplay(settlement.amount, currency)}）`
          : "";
      // X07 借還款顯示動作名稱（代墊、收款…），不是「轉帳」
      const parties = lists
        ? debtTransferParties(tx, [
            ...lists.accounts,
            ...(submission.counterparty ? [submission.counterparty] : []),
          ])
        : undefined;
      const label = parties
        ? debtActionOption(parseDebtEntryNote(tx.note, parties.direction).action).label
        : transactionTypeLabel(tx.type);
      showToast({
        message: `${verb}${label} ${formatForDisplay(tx.amount, currency)}${feeText}${released ? "，並解除銷帳" : ""}`,
      });
    },
    [source, notifyChanged, lists, form.options.transaction, showToast, formatForDisplay],
  );

  const editing = form.options.transaction;
  const prefill =
    !editing && form.options.prefill && lists
      ? sanitizePrefill(form.options.prefill, lists)
      : undefined;

  // 不靠滑動的刪除路徑（L04）：鍵盤、VoiceOver 使用者也刪得到；可以復原，所以不再多問一次
  const handleDelete = useCallback(() => {
    if (!editing) return;
    setOpen(false);
    void deleteTransaction(editing);
  }, [editing, deleteTransaction]);

  return (
    <TransactionFormContext.Provider value={openForm}>
      <PageAccountContext.Provider value={setPageAccountId}>{children}</PageAccountContext.Provider>
      <BottomSheet
        open={open}
        onOpenChange={setOpen}
        title={editing ? "修改交易" : "記一筆"}
        headerActions={
          editing && (
            <Button
              type="button"
              variant="ghost"
              onClick={handleDelete}
              aria-label={
                form.fee
                  ? "刪除這筆轉帳（含手續費）"
                  : form.settlement
                    ? "刪除這筆交易（含銷帳差額）"
                    : "刪除這筆交易"
              }
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 aria-hidden />
              刪除
            </Button>
          )
        }
        description="輸入金額，選擇帳戶、分類與日期"
        // 不自動聚焦：避免一打開就出現焦點框或叫出系統鍵盤；金額用自訂鍵盤輸入
        onOpenAutoFocus={(e) => e.preventDefault()}
        size="full"
      >
        {lists && !form.loading ? (
          <TransactionForm
            key={form.key}
            accounts={lists.accounts}
            categories={lists.categories}
            transaction={editing}
            feeTransaction={form.fee}
            settlementTransaction={form.settlement}
            debtBalances={lists.debtBalances}
            initialDebt={editing ? undefined : form.options.debt}
            initialType={form.options.type}
            prefill={prefill}
            preferredAccountId={pageAccountId ?? lastAccountId}
            rateDefaults={lists.rateDefaults}
            foreignCurrencies={foreignCurrencyOptions(
              [editing?.originalCurrency ?? prefill?.originalCurrency, lastForeignCurrency],
              lists.accounts.filter(isRegularAccount),
              appConfig.defaultCurrency,
            )}
            onSubmit={handleSubmit}
          />
        ) : (
          <p className="p-8 text-center text-sm text-muted-foreground">讀取中…</p>
        )}
      </BottomSheet>
    </TransactionFormContext.Provider>
  );
}

/**
 * 開啟記帳表單：openTransactionForm() 新增；openTransactionForm({ transaction }) 修改；
 * openTransactionForm({ prefill }) 用初始值新增（同 useOpenNewTransaction）。
 */
export function useTransactionForm(): (options?: OpenTransactionFormOptions) => void {
  const open = useContext(TransactionFormContext);
  if (!open) throw new Error("useTransactionForm 必須在 TransactionFormProvider 內使用");
  return open;
}

/**
 * 在這頁按「＋」新增時，預設帶入這個帳戶（轉帳是轉出帳戶）；離開頁面或 accountId 變成 undefined 就恢復
 * 「上一次用的帳戶」。封存、往來對象等不能選的帳戶會自動退回預設帳戶。修改交易、範本與複製一筆
 * 自帶帳戶時不受影響。
 */
export function usePageAccountForNewTransaction(accountId: ID | undefined): void {
  const setPageAccountId = useContext(PageAccountContext);
  if (!setPageAccountId) {
    throw new Error("usePageAccountForNewTransaction 必須在 TransactionFormProvider 內使用");
  }
  useEffect(() => {
    setPageAccountId(accountId);
    return () => setPageAccountId(undefined);
  }, [accountId, setPageAccountId]);
}

/**
 * T09：用初始值開一張「新增」表單，給範本與 T10 複製一筆用。
 *
 *   const openNew = useOpenNewTransaction();
 *   openNew({ type: "expense", amount: 60, accountId, categoryId, tagIds, note: "早餐" });
 *   // T10：openNew(prefillFromTransaction(tx, findTransferFee(tx.id, all)))
 *
 * 存檔是全新的一筆（新 id、建立時間），日期今天、時間現在；不能用的欄位會略過或改用預設，
 * 使用者在表單上確認後才寫入。
 */
export function useOpenNewTransaction(): (prefill: TransactionPrefill) => void {
  const open = useTransactionForm();
  return useCallback((prefill: TransactionPrefill) => open({ prefill }), [open]);
}
