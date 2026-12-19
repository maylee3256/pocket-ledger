"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/libs/shared-library/utils";
import Link from "next/link";
import { ChevronRight, Hash } from "lucide-react";
import { kindFlow, Money, MoneyFlowProvider } from "@/components/Money/Money";
import { appConfig } from "@/project-library/config/appConfig";
import { sharePercent } from "@/project-library/dataTransfer/categoryReport";
import type { ReportFilter } from "@/project-library/dataTransfer/customReport";
import { buildTagRanking } from "@/project-library/dataTransfer/tagReport";
import {
  DEFAULT_SEARCH_FILTERS,
  serializeSearchFilters,
} from "@/project-library/dataTransfer/transactionSearch";
import type { CategoryKind, ID } from "@/project-library/interface/ledger";
import { SegmentedToggle } from "./SegmentedToggle";
import type { ReportData } from "./useReportData";

const KIND_LABEL: Record<CategoryKind, string> = { expense: "支出", income: "收入" };
const KIND_OPTIONS = [
  { value: "expense", label: "支出" },
  { value: "income", label: "收入" },
] as const;

/**
 * 標籤排行（R06）：所選期間支出或收入依標籤加總，由大到小。規則在 dataTransfer/tagReport.ts。
 * - 點一列到搜尋頁看同期間、同類型、該標籤的交易，那裡的合計就是這一列的金額。
 * - 多標籤交易在每個標籤各算一次，所以列表下方註明各標籤加總會大於實際花費。
 * - 還沒有任何標籤時整個區塊不顯示。
 * - 報表有標籤、專案或排除篩選時不給連結：搜尋頁表達不了這些條件，金額會對不上。
 */
export function TagRankingSection({
  data,
  filter,
}: {
  data: ReportData | undefined;
  filter: ReportFilter;
}) {
  const currency = appConfig.defaultCurrency;
  const [kind, setKind] = useState<CategoryKind>("expense");
  const tags = data?.tags;
  const linkable =
    filter.tagIds.length === 0 && filter.projectIds.length === 0 && filter.excluded.length === 0;

  if (!tags || tags.length === 0) return null;

  const ranking = data
    ? buildTagRanking(data.transactions, tags, data.accounts, kind, currency)
    : undefined;
  const max = ranking?.rows[0]?.amount ?? 0;
  const rankedSum = ranking?.rows.reduce((s, r) => s + r.amount, 0) ?? 0;

  const searchHref = (tagId: ID) => {
    const qs = serializeSearchFilters({
      ...DEFAULT_SEARCH_FILTERS,
      period: "custom",
      ...data!.range,
      accountIds: filter.accountIds,
      categoryIds: filter.categoryIds,
      tagIds: [tagId],
      types: [kind],
    });
    return `/search?${qs}` as const;
  };

  return (
    <MoneyFlowProvider flow={kindFlow(kind)}>
      <section aria-labelledby="tag-ranking-title" className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 id="tag-ranking-title" className="text-sm font-medium text-muted-foreground">
            標籤排行
          </h2>
          <SegmentedToggle
            label="支出或收入"
            options={KIND_OPTIONS}
            value={kind}
            onChange={setKind}
          />
        </div>

        <div className="space-y-2 rounded-xl border bg-card p-3">
          {!ranking ? (
            <p className="py-6 text-center text-sm text-muted-foreground">載入中…</p>
          ) : ranking.rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              這段期間沒有貼標籤的{KIND_LABEL[kind]}
            </p>
          ) : (
            <ol className="divide-y">
              {ranking.rows.map((row, i) => (
                <li key={row.tagId}>
                  <RankRow
                    href={linkable ? searchHref(row.tagId) : undefined}
                    label={`第 ${i + 1} 名 ${row.name}，${row.count} 筆，看明細`}
                  >
                    <span className="flex items-center gap-2 text-sm">
                      <span className="w-4 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                        {i + 1}
                      </span>
                      <Hash className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{row.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {row.count} 筆・{sharePercent(row.amount, ranking.total)}%
                      </span>
                      <Money
                        amount={row.amount}
                        currency={currency}
                        tone={kind}
                        className="w-24 text-right"
                      />
                      <ChevronRight
                        className={cn(
                          "size-4 shrink-0 text-muted-foreground",
                          !linkable && "invisible",
                        )}
                        aria-hidden
                      />
                    </span>
                    {/* 長度相對於第一名，一眼看出差距；數值以右邊金額為準 */}
                    <span aria-hidden className="ml-6 block h-1.5 rounded-full bg-muted">
                      <span
                        className={cn(
                          "block h-full rounded-full",
                          kind === "income" ? "bg-income" : "bg-expense",
                        )}
                        style={{ width: `${max > 0 ? (row.amount / max) * 100 : 0}%` }}
                      />
                    </span>
                  </RankRow>
                </li>
              ))}
            </ol>
          )}

          {ranking && ranking.total > 0 && (
            <dl className="space-y-1 border-t pt-2 text-xs text-muted-foreground">
              <div className="flex justify-between">
                <dt>未貼標籤（{ranking.untagged.count} 筆）</dt>
                <dd>
                  <Money amount={ranking.untagged.amount} currency={currency} />
                </dd>
              </div>
              <div className="flex justify-between">
                <dt>期間{KIND_LABEL[kind]}合計（每筆一次）</dt>
                <dd>
                  <Money amount={ranking.total} currency={currency} />
                </dd>
              </div>
            </dl>
          )}
        </div>

        {ranking && ranking.multiTagCount > 0 && (
          <p className="text-xs text-muted-foreground">
            有 {ranking.multiTagCount} 筆貼了多個標籤，在每個標籤各算一次，所以各標籤加總（
            <Money amount={rankedSum} currency={currency} />
            ）會大於有標籤的實際{KIND_LABEL[kind]}（
            <Money amount={ranking.taggedTotal} currency={currency} />
            ）。
          </p>
        )}
        {!!ranking?.missingRateCount && (
          <p className="text-center text-xs text-muted-foreground">
            {ranking.missingRateCount} 筆外幣{KIND_LABEL[kind]}缺匯率未計入
          </p>
        )}
      </section>
    </MoneyFlowProvider>
  );
}

function RankRow({
  href,
  label,
  children,
}: {
  href?: `/search?${string}`;
  label: string;
  children: ReactNode;
}) {
  const className =
    "block space-y-1 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
  return href ? (
    <Link href={href} aria-label={label} className={className}>
      {children}
    </Link>
  ) : (
    <div className={className}>{children}</div>
  );
}
