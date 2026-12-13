"use client";

import { useEffect, useState } from "react";
import { Chart, type ChartContext } from "@/components/Chart/Chart";
import { Money } from "@/components/Money/Money";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import type { MonthKey } from "@/project-library/dataTransfer/dailyGroups";
import { formatCompactAmountForDisplay } from "@/project-library/dataTransfer/money";
import {
  buildMonthlyTrend,
  TREND_MONTH_OPTIONS,
  trendMonthLabel,
  trendRange,
  type TrendMonthCount,
  type TrendPoint,
} from "@/project-library/dataTransfer/trendReport";
import type { Account, Transaction } from "@/project-library/interface/ledger";
import { SegmentedToggle } from "./SegmentedToggle";

interface TrendData {
  key: string;
  transactions: Transaction[];
  accounts: Account[];
}

const COUNT_OPTIONS = TREND_MONTH_OPTIONS.map((n) => ({ value: n, label: `${n} 個月` }));

/**
 * 收支趨勢（R03）：以報表頁目前的月份為終點，近 6／12 個月的收入、支出長條圖。
 * - 範圍跟單月不同，所以自己查交易，只拿 month 當終點（見 ReportsView 註解）。
 * - 每月數字在 dataTransfer/trendReport.ts 算，跟 R01 同一套加總：切到某月時的總覽數字 = 這裡那一月。
 * - 手機沒有 hover：點長條顯示當月收入、支出、結餘；下方表格同時列出每月數字（<Money>）。
 */
export function IncomeTrendSection({ month }: { month: MonthKey }) {
  const currency = appConfig.defaultCurrency;
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [count, setCount] = useState<TrendMonthCount>(6);
  const [loaded, setLoaded] = useState<TrendData>();
  const key = `${month}/${count}`;

  useEffect(() => {
    let cancelled = false;
    Promise.all([source.listAccounts(), source.listTransactions(trendRange(month, count))])
      .then(([accounts, transactions]) => {
        if (!cancelled) setLoaded({ key, accounts, transactions });
      })
      .catch((e: unknown) => console.error("讀取收支趨勢失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision, month, count, key]);

  // 切換月份或月數時不顯示舊範圍的數字
  const current = loaded?.key === key ? loaded : undefined;
  const trend = current
    ? buildMonthlyTrend(month, count, current.transactions, current.accounts, currency)
    : undefined;
  const points = trend?.points ?? [];
  const labels = points.map((p, i) => trendMonthLabel(p.month, i));

  const buildOption = ({ theme, amountLabel, hidden }: ChartContext) => ({
    grid: { left: 4, right: 4, top: 28, bottom: 4, containLabel: true },
    legend: {
      top: 0,
      right: 0,
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: theme.mutedText, fontSize: 12 },
      // 點圖例切換系列在手機上容易誤觸，數字已在下方表格，只當說明用
      selectedMode: false,
    },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params: { dataIndex: number }[]) => {
        const p = points[params[0]?.dataIndex ?? -1];
        if (!p) return "";
        return [
          p.month.replace("-", "/"),
          `收入 ${amountLabel(p.income, currency)}`,
          `支出 ${amountLabel(p.expense, currency)}`,
          `結餘 ${amountLabel(p.net, currency)}`,
        ].join("<br/>");
      },
    },
    xAxis: {
      type: "category",
      data: labels,
      axisTick: { show: false },
      axisLine: { lineStyle: { color: theme.border } },
      axisLabel: { color: theme.mutedText, fontSize: 11, interval: 0, hideOverlap: true },
    },
    yAxis: {
      type: "value",
      splitNumber: 3,
      splitLine: { lineStyle: { color: theme.border } },
      axisLabel: {
        color: theme.mutedText,
        fontSize: 11,
        // 隱藏金額（S03）時軸刻度也遮蔽
        formatter: (v: number) => formatCompactAmountForDisplay(v, currency, hidden),
      },
    },
    series: [
      {
        name: "收入",
        type: "bar",
        data: points.map((p) => p.income),
        itemStyle: { color: theme.primary, borderRadius: [3, 3, 0, 0] },
        barMaxWidth: 16,
      },
      {
        name: "支出",
        type: "bar",
        data: points.map((p) => p.expense),
        itemStyle: { color: theme.series[1], borderRadius: [3, 3, 0, 0] },
        barMaxWidth: 16,
      },
    ],
  });

  return (
    <section aria-labelledby="income-trend-title" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 id="income-trend-title" className="text-sm font-medium text-muted-foreground">
          收支趨勢
        </h2>
        <SegmentedToggle label="月數" options={COUNT_OPTIONS} value={count} onChange={setCount} />
      </div>

      <div className="space-y-3 rounded-xl border bg-card p-3">
        {trend ? (
          <>
            <Chart
              ariaLabel={`近 ${count} 個月收入與支出長條圖，各月數字見下方表格`}
              className="h-56"
              currency={currency}
              buildOption={buildOption}
            />
            <TrendTable points={[...points].reverse()} currency={currency} />
          </>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">載入中…</p>
        )}
      </div>

      <p className="text-center text-xs text-muted-foreground">
        轉帳不計入收支
        {trend?.missingRateCount ? `・${trend.missingRateCount} 筆外幣交易缺匯率未計入` : ""}
      </p>
    </section>
  );
}

/** 每月數字表（新到舊）：兼當圖表的數值說明，沒有交易的月份也列出 0 */
function TrendTable({ points, currency }: { points: TrendPoint[]; currency: string }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-xs text-muted-foreground">
          <th scope="col" className="py-1 text-left font-normal">
            月份
          </th>
          <th scope="col" className="py-1 text-right font-normal">
            收入
          </th>
          <th scope="col" className="py-1 text-right font-normal">
            支出
          </th>
          <th scope="col" className="py-1 text-right font-normal">
            結餘
          </th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {points.map((p) => (
          <tr key={p.month}>
            <th scope="row" className="py-1.5 text-left font-normal tabular-nums">
              {p.month.replace("-", "/")}
            </th>
            <td className="py-1.5 text-right">
              <Money amount={p.income} currency={currency} tone="income" />
            </td>
            <td className="py-1.5 text-right">
              <Money amount={p.expense} currency={currency} tone="expense" />
            </td>
            <td className="py-1.5 text-right">
              <Money amount={p.net} currency={currency} tone="signed" />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
