"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import {
  CalendarRange,
  CheckSquare,
  ChevronDown,
  Hash,
  Search,
  SearchX,
  Tag,
  WalletCards,
  X,
} from "lucide-react";
import { Money } from "@/components/Money/Money";
import { BatchEditBar } from "@/components/TransactionList/BatchEditBar";
import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { useTransactionSelection } from "@/components/TransactionList/useTransactionSelection";
import { Button } from "@/libs/design-system/components/button";
import { Input } from "@/libs/design-system/components/input";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { buildMonthlyLedger, type MonthlyLedger } from "@/project-library/dataTransfer/dailyGroups";
import {
  countExtraFilters,
  DEFAULT_SEARCH_FILTERS,
  formatSearchPeriod,
  parseSearchFilters,
  resolveSearchPeriod,
  serializeSearchFilters,
  shouldShowYear,
  toggleId,
  toTransactionQuery,
  type SearchFilters,
} from "@/project-library/dataTransfer/transactionSearch";
import { todayISO, TRANSACTION_TYPE_OPTIONS } from "@/project-library/dataTransfer/transactions";
import type {
  Account,
  Category,
  ID,
  Tag as LedgerTag,
  Project,
} from "@/project-library/interface/ledger";
import {
  AccountFilterSheet,
  CategoryFilterSheet,
  PeriodFilterSheet,
  TagFilterSheet,
} from "@/components/Filter/SearchFilterSheets";

interface LoadedResult {
  /** 這份結果對應的查詢；條件變了但新結果還沒回來時不顯示舊的，避免筆數與條件對不上 */
  key: string;
  ledger: MonthlyLedger;
  accounts: Account[];
  categories: Category[];
  tags: LedgerTag[];
  accountsById: Map<ID, Account>;
  categoriesById: Map<ID, Category>;
  projectsById: Map<ID, Project>;
  tagsById: Map<ID, LedgerTag>;
}

type OpenSheet = "period" | "account" | "category" | "tag" | undefined;

/** 關鍵字停止輸入多久後才寫入網址並查詢；打字時不必每個字都掃一次全部交易 */
const KEYWORD_DEBOUNCE_MS = 250;

/**
 * 改條件一律從目前網址讀、改完寫回網址（replaceState，不新增瀏覽紀錄、不重新載入頁面）。
 * useSearchParams 在 transition 裡才更新，從 window.location 讀才不會在連續操作時用到舊值。
 */
function updateFilters(change: (current: SearchFilters) => SearchFilters) {
  const current = parseSearchFilters(new URLSearchParams(window.location.search));
  const qs = serializeSearchFilters(change(current));
  window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
}

/**
 * 搜尋與篩選（L02）。條件 → TransactionQuery → listTransactions，規則都在 project-library；
 * 這裡只管條件的輸入與結果排版。收支合計沿用 L01：轉帳不計入、非主幣別帳戶不計入並註明筆數。
 */
export function TransactionSearch() {
  const params = useSearchParams();
  const filters = parseSearchFilters(params);
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<LoadedResult>();
  const [openSheet, setOpenSheet] = useState<OpenSheet>();
  const [keywordInput, setKeywordInput] = useState(filters.keyword);

  const today = todayISO();
  const range = resolveSearchPeriod(filters, today);
  const query = toTransactionQuery(filters, today);
  const queryKey = JSON.stringify(query);

  useEffect(() => {
    if (keywordInput === filters.keyword) return;
    const timer = setTimeout(
      () => updateFilters((f) => ({ ...f, keyword: keywordInput })),
      KEYWORD_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [keywordInput, filters.keyword]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      source.listAccounts(),
      source.listCategories(),
      source.listProjects(),
      source.listTransactions(JSON.parse(queryKey)),
      source.listTags(),
    ])
      .then(([accounts, categories, projects, transactions, tags]) => {
        if (cancelled) return;
        setLoaded({
          key: queryKey,
          ledger: buildMonthlyLedger(transactions, accounts, appConfig.defaultCurrency),
          accounts,
          categories,
          tags,
          accountsById: new Map(accounts.map((a) => [a.id, a])),
          categoriesById: new Map(categories.map((c) => [c.id, c])),
          projectsById: new Map(projects.map((p) => [p.id, p])),
          tagsById: new Map(tags.map((t) => [t.id, t])),
        });
      })
      .catch((e: unknown) => console.error("搜尋交易失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision, queryKey]);

  const current = loaded?.key === queryKey ? loaded : undefined;
  // L05 選取模式：條件一變就清空選取，只能批次編輯畫面上這份結果
  const visible = current?.ledger.groups.flatMap((g) => g.transactions) ?? [];
  const selection = useTransactionSelection(queryKey, visible);
  const hasExtraFilters = countExtraFilters(filters) > 0 || keywordInput.trim() !== "";
  const clearAll = () => {
    setKeywordInput("");
    updateFilters((f) => ({ ...DEFAULT_SEARCH_FILTERS, period: f.period, from: f.from, to: f.to }));
  };

  return (
    <div className="space-y-3 p-4">
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          aria-label="關鍵字"
          placeholder="備註、分類或帳戶名稱"
          value={keywordInput}
          onChange={(e) => setKeywordInput(e.target.value)}
          // 按鍵盤的「搜尋」收起鍵盤並立刻查詢，不等 debounce
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.currentTarget.blur();
            updateFilters((f) => ({ ...f, keyword: keywordInput }));
          }}
          className="h-10 rounded-full pr-9 pl-9 text-base [&::-webkit-search-cancel-button]:hidden"
        />
        {keywordInput && (
          <button
            type="button"
            aria-label="清除關鍵字"
            onClick={() => {
              setKeywordInput("");
              updateFilters((f) => ({ ...f, keyword: "" }));
            }}
            className="absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>

      <div className="-mx-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4">
        <FilterChip
          icon={<CalendarRange />}
          active={filters.period !== "thisMonth"}
          onClick={() => setOpenSheet("period")}
        >
          {formatSearchPeriod(filters)}
        </FilterChip>
        <FilterChip
          icon={<WalletCards />}
          active={filters.accountIds.length > 0}
          onClick={() => setOpenSheet("account")}
        >
          {selectionLabel("帳戶", filters.accountIds, loaded?.accountsById)}
        </FilterChip>
        <FilterChip
          icon={<Tag />}
          active={filters.categoryIds.length > 0}
          onClick={() => setOpenSheet("category")}
        >
          {selectionLabel("分類", filters.categoryIds, loaded?.categoriesById)}
        </FilterChip>
        {/* T06：沒有任何標籤、也沒有用標籤篩選（例如從 R06 排行點進來）時不顯示 */}
        {(filters.tagIds.length > 0 || (loaded?.tags.length ?? 0) > 0) && (
          <FilterChip
            icon={<Hash />}
            active={filters.tagIds.length > 0}
            onClick={() => setOpenSheet("tag")}
          >
            {selectionLabel("標籤", filters.tagIds, loaded?.tagsById)}
          </FilterChip>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div role="group" aria-label="類型" className="flex gap-2">
          {TRANSACTION_TYPE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={filters.types.includes(option.value)}
              onClick={() =>
                updateFilters((f) => ({ ...f, types: toggleId(f.types, option.value) }))
              }
              className={chipClass}
            >
              {option.label}
            </button>
          ))}
        </div>
        {hasExtraFilters && (
          <Button variant="ghost" size="sm" className="ml-auto text-primary" onClick={clearAll}>
            清除條件
          </Button>
        )}
      </div>

      <ResultSummary
        result={current}
        action={
          current && current.ledger.count > 0 && !selection.active ? (
            <Button
              variant="ghost"
              size="sm"
              className="-my-1 text-primary"
              onClick={selection.enter}
            >
              <CheckSquare /> 選取
            </Button>
          ) : undefined
        }
      />

      {current &&
        (current.ledger.count === 0 ? (
          <EmptyResult onClear={hasExtraFilters ? clearAll : undefined} />
        ) : (
          <DailyTransactionList
            groups={current.ledger.groups}
            accountsById={current.accountsById}
            categoriesById={current.categoriesById}
            projectsById={current.projectsById}
            showYear={shouldShowYear(range, today)}
            {...(selection.active && {
              selectedIds: selection.selectedIds,
              onSelect: selection.toggle,
              onToggleDay: (group) => selection.toggleMany(group.transactions),
            })}
          />
        ))}

      {current && selection.active && (
        <BatchEditBar
          selection={selection}
          transactions={visible}
          accounts={current.accounts}
          categories={current.categories}
          selectAllLabel="全選結果"
        />
      )}

      <PeriodFilterSheet
        open={openSheet === "period"}
        onOpenChange={(open) => setOpenSheet(open ? "period" : undefined)}
        filters={filters}
        today={today}
        onChange={(period) => updateFilters((f) => ({ ...f, ...period }))}
      />
      <AccountFilterSheet
        open={openSheet === "account"}
        onOpenChange={(open) => setOpenSheet(open ? "account" : undefined)}
        accounts={loaded?.accounts ?? []}
        selected={filters.accountIds}
        onChange={(change) => updateFilters((f) => ({ ...f, accountIds: change(f.accountIds) }))}
      />
      <CategoryFilterSheet
        open={openSheet === "category"}
        onOpenChange={(open) => setOpenSheet(open ? "category" : undefined)}
        categories={loaded?.categories ?? []}
        selected={filters.categoryIds}
        onChange={(change) => updateFilters((f) => ({ ...f, categoryIds: change(f.categoryIds) }))}
      />
      <TagFilterSheet
        open={openSheet === "tag"}
        onOpenChange={(open) => setOpenSheet(open ? "tag" : undefined)}
        tags={loaded?.tags ?? []}
        selected={filters.tagIds}
        onChange={(change) => updateFilters((f) => ({ ...f, tagIds: change(f.tagIds) }))}
      />
    </div>
  );
}

/** 篩選按鈕上的文字：沒選是「帳戶」，選一個顯示名稱，選多個顯示「帳戶 3」 */
function selectionLabel(
  label: string,
  ids: readonly ID[],
  byId: ReadonlyMap<ID, { name: string }> | undefined,
): string {
  if (ids.length === 0) return label;
  if (ids.length === 1) return byId?.get(ids[0])?.name ?? `${label} 1`;
  return `${label} ${ids.length}`;
}

const chipClass =
  "flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-medium aria-pressed:text-primary [&_svg]:size-4 [&_svg]:shrink-0";

function FilterChip({
  icon,
  active,
  onClick,
  children,
}: {
  icon: ReactNode;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      // 有設條件時跟類型按鈕一樣用強調色，一眼看出哪些條件生效
      aria-pressed={active}
      onClick={onClick}
      className={cn(chipClass, "max-w-[14rem]")}
    >
      {icon}
      <span className="truncate">{children}</span>
      <ChevronDown className="text-muted-foreground" aria-hidden />
    </button>
  );
}

function ResultSummary({
  result,
  action,
}: {
  result: LoadedResult | undefined;
  /** L05「選取」按鈕，放在筆數右邊 */
  action?: ReactNode;
}) {
  const summary = result?.ledger.summary;
  const currency = appConfig.defaultCurrency;
  return (
    <section aria-label="搜尋結果合計" className="rounded-xl border bg-card p-3">
      <div className="flex items-center justify-between pb-2">
        <p className="text-sm font-medium" aria-live="polite">
          {result ? `共 ${result.ledger.count} 筆` : "搜尋中…"}
        </p>
        {action}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <SummaryItem label="收入">
          <Money amount={summary?.income ?? 0} currency={currency} tone="income" />
        </SummaryItem>
        <SummaryItem label="支出">
          <Money amount={summary?.expense ?? 0} currency={currency} tone="expense" />
        </SummaryItem>
        <SummaryItem label="結餘">
          <Money amount={summary?.net ?? 0} currency={currency} tone="signed" />
        </SummaryItem>
      </div>
      <p className="pt-2 text-center text-xs text-muted-foreground">
        {result?.ledger.missingRateCount
          ? `${result.ledger.missingRateCount} 筆外幣交易缺匯率未計入（點該筆補填匯率）`
          : ""}
      </p>
    </section>
  );
}

function SummaryItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 text-center">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="truncate text-base font-semibold">{children}</p>
    </div>
  );
}

function EmptyResult({ onClear }: { onClear?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
      <SearchX className="size-8 text-muted-foreground" aria-hidden />
      <p className="text-sm text-muted-foreground">沒有符合條件的交易</p>
      {onClear && (
        <Button variant="outline" onClick={onClear}>
          清除條件
        </Button>
      )}
    </div>
  );
}
