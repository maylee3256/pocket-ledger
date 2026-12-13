"use client";

import { useEffect, useState } from "react";
import { Chart, type ChartContext } from "@/components/Chart/Chart";
import { Money } from "@/components/Money/Money";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { useLedgerUIStore } from "@/project-library/contexts/zustand/LedgerUIStoreContext";
import { monthRange, type MonthKey } from "@/project-library/dataTransfer/dailyGroups";
import { formatCompactAmountForDisplay } from "@/project-library/dataTransfer/money";
import {
  netWorthTrend,
  trendMonths,
  type NetWorthTrendPoint,
} from "@/project-library/dataTransfer/netWorthTrend";
import type { Account, Transaction } from "@/project-library/interface/ledger";

/** 最多畫幾個月（以報表頁選的月份為終點） */
const TREND_MONTHS = 12;

interface Loaded {
  month: MonthKey;
  accounts: Account[];
  transactions: Transaction[];
}

/** "2026-03" → "3月"；1 月與第一個點帶年份，跨年時看得出來 */
function monthLabel(month: MonthKey, index: number): string {
  const [year, m] = month.split("-");
  const label = `${Number(m)}月`;
  return index === 0 || m === "01" ? `${year.slice(2)}年${label}` : label;
}

/**
 * 淨資產走勢（R08）：以報表頁選的月份為終點，近 12 個月每月月底的淨資產折線。
 * 數字規則在 dataTransfer/netWorthTrend.ts（跟帳戶頁 A03 總覽同一套，月底之後的交易不計入）。
 * 範圍跟單月不同，所以自己查資料（只查到終點月底），不吃 ReportsView 的 MonthReportData。
 * 圖下方的「逐月數字」是給螢幕閱讀器與想看確切金額的人：圖表本身只是一張圖。
 */
export function NetWorthTrendSection() {
  const month = useLedgerUIStore((s) => s.month);
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<Loaded>();
  const currency = appConfig.defaultCurrency;

  useEffect(() => {
    let cancelled = false;
    Promise.all([source.listAccounts(), source.listTransactions({ to: monthRange(month).to })])
      .then(([accounts, transactions]) => {
        if (!cancelled) setLoaded({ month, accounts, transactions });
      })
      .catch((e: unknown) => console.error("讀取淨資產走勢失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision, month]);

  const current = loaded?.month === month ? loaded : undefined;
  const points = current
    ? netWorthTrend(
        current.accounts,
        current.transactions,
        trendMonths(month, TREND_MONTHS, current.transactions),
        currency,
      )
    : undefined;
  const last = points?.at(-1);
  const prev = points && points.length > 1 ? points.at(-2) : undefined;
  const missing = [...new Set(points?.flatMap((p) => p.missingCurrencies) ?? [])].sort();

  const buildOption = ({ theme, amountLabel, hidden }: ChartContext) => ({
    grid: { left: 8, right: 12, top: 12, bottom: 4, containLabel: true },
    tooltip: {
      trigger: "axis",
      formatter: (params: { dataIndex: number }[]) => {
        const p = points?.[params[0]?.dataIndex ?? -1];
        return p ? `${p.asOf}<br/>淨資產 ${amountLabel(p.netWorth, currency)}` : "";
      },
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: points?.map((p, i) => monthLabel(p.month, i)) ?? [],
      axisLine: { lineStyle: { color: theme.border } },
      axisTick: { show: false },
      axisLabel: { color: theme.mutedText, fontSize: 10, hideOverlap: true },
    },
    yAxis: {
      type: "value",
      scale: true,
      splitNumber: 3,
      splitLine: { lineStyle: { color: theme.border } },
      axisLabel: {
        color: theme.mutedText,
        fontSize: 10,
        formatter: (v: number) => formatCompactAmountForDisplay(v, currency, hidden),
      },
    },
    series: [
      {
        type: "line",
        data: points?.map((p) => p.netWorth) ?? [],
        symbol: "circle",
        symbolSize: 6,
        lineStyle: { color: theme.primary, width: 2 },
        itemStyle: { color: theme.primary },
        areaStyle: { color: theme.primary, opacity: 0.08 },
      },
    ],
  });

  return (
    <section aria-labelledby="net-worth-trend-title" className="space-y-2">
      <h2 id="net-worth-trend-title" className="text-sm font-medium text-muted-foreground">
        淨資產走勢
      </h2>
      <div className="space-y-3 rounded-xl border bg-card p-3">
        {last ? (
          <>
            <div className="flex items-end justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{last.asOf} 月底淨資產</p>
                <Money
                  amount={last.netWorth}
                  currency={currency}
                  tone="signed"
                  className="block text-xl font-semibold"
                />
              </div>
              {prev && (
                <p className="text-right text-xs text-muted-foreground">
                  較上月
                  <Money
                    amount={last.netWorth - prev.netWorth}
                    currency={currency}
                    tone="signed"
                    showPlus
                    className="block text-sm font-medium"
                  />
                </p>
              )}
            </div>
            <Chart
              ariaLabel="每月月底淨資產折線圖，逐月數字見下方"
              className="h-48"
              currency={currency}
              notMerge
              buildOption={buildOption}
            />
            <MonthlyList points={points ?? []} currency={currency} />
          </>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">載入中…</p>
        )}
      </div>
      <p className="text-center text-xs text-muted-foreground">
        月底之後的交易（含分期未來期數）不計入該月
        {missing.length > 0 && `・${missing.join("、")} 缺匯率未計入（可在帳戶設定估值匯率）`}
      </p>
    </section>
  );
}

function MonthlyList({ points, currency }: { points: NetWorthTrendPoint[]; currency: string }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer touch-manipulation py-1 text-xs text-primary">
        逐月數字
      </summary>
      <table className="mt-1 w-full text-xs tabular-nums">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="py-1 text-left font-normal">月份</th>
            <th className="py-1 text-right font-normal">資產</th>
            <th className="py-1 text-right font-normal">負債</th>
            <th className="py-1 text-right font-normal">淨資產</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {[...points].reverse().map((p) => (
            <tr key={p.month}>
              <td className="py-1.5">{p.month}</td>
              <td className="py-1.5 text-right">
                <Money amount={p.assets} currency={currency} />
              </td>
              <td className="py-1.5 text-right">
                <Money amount={p.liabilities} currency={currency} />
              </td>
              <td className="py-1.5 text-right">
                <Money amount={p.netWorth} currency={currency} tone="signed" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
