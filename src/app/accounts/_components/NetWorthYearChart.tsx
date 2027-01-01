"use client";

import { Chart, type ChartContext } from "@/components/Chart/Chart";
import { Money } from "@/components/Money/Money";
import { appConfig } from "@/project-library/config/appConfig";
import { monthOf } from "@/project-library/dataTransfer/dailyGroups";
import { formatCompactAmountForDisplay } from "@/project-library/dataTransfer/money";
import { netWorthTrend } from "@/project-library/dataTransfer/netWorthTrend";
import { todayISO } from "@/project-library/dataTransfer/transactions";
import { buildMonthlyTrend, trendMonthLabel } from "@/project-library/dataTransfer/trendReport";
import type { Account, Transaction } from "@/project-library/interface/ledger";

const MONTH_COUNT = 12;

/**
 * 帳戶頁的近 12 個月走勢（含本月，可跨年）：每月支出、收入長條（左軸）加月底淨資產折線（右軸），下方列本月收支。
 * 數字跟報表頁同一套：收支用 buildMonthlyTrend（R03），淨資產用 netWorthTrend（R08）。
 */
export function NetWorthYearChart({
  accounts,
  transactions,
}: {
  accounts: Account[];
  transactions: Transaction[];
}) {
  const currency = appConfig.defaultCurrency;
  const month = monthOf(todayISO());
  const [year, monthNumber] = month.split("-").map(Number);
  const { points } = buildMonthlyTrend(month, MONTH_COUNT, transactions, accounts, currency);
  const netWorth = netWorthTrend(
    accounts,
    transactions,
    points.map((p) => p.month),
    currency,
  );
  const current = points[points.length - 1];

  const buildOption = ({ theme, amountLabel, hidden }: ChartContext) => {
    const valueAxis = {
      type: "value",
      splitNumber: 3,
      axisLabel: {
        color: theme.mutedText,
        fontSize: 10,
        formatter: (v: number) => formatCompactAmountForDisplay(v, currency, hidden),
      },
    };
    const bar = { type: "bar", barMaxWidth: 10, barGap: "10%" };
    return {
      grid: { left: 0, right: 0, top: 28, bottom: 0, containLabel: true },
      legend: {
        top: 0,
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: theme.mutedText, fontSize: 12 },
        selectedMode: false,
      },
      tooltip: {
        trigger: "axis",
        formatter: (params: { dataIndex: number }[]) => {
          const i = params[0]?.dataIndex ?? -1;
          const p = points[i];
          if (!p) return "";
          return [
            p.month.replace("-", "/"),
            `支出 ${amountLabel(p.expense, currency)}`,
            `收入 ${amountLabel(p.income, currency)}`,
            `淨資產 ${amountLabel(netWorth[i].netWorth, currency)}`,
          ].join("<br/>");
        },
      },
      xAxis: {
        type: "category",
        data: points.map((p, i) => trendMonthLabel(p.month, i)),
        axisTick: { show: false },
        axisLine: { lineStyle: { color: theme.border } },
        axisLabel: { color: theme.mutedText, fontSize: 10, hideOverlap: true },
      },
      yAxis: [
        { ...valueAxis, show: false, splitLine: { lineStyle: { color: theme.border } } },
        // 淨資產用右軸：量級通常遠大於單月收支，共用一軸長條會被壓扁
        { ...valueAxis, scale: true, splitLine: { show: false } },
      ],
      series: [
        {
          ...bar,
          name: "支出",
          data: points.map((p) => p.expense),
          itemStyle: { color: theme.expense },
        },
        {
          ...bar,
          name: "收入",
          data: points.map((p) => p.income),
          itemStyle: { color: theme.income },
        },
        {
          type: "line",
          name: "淨資產",
          yAxisIndex: 1,
          data: netWorth.map((p) => p.netWorth),
          symbol: "circle",
          symbolSize: 5,
          lineStyle: { color: theme.series[0], width: 2 },
          itemStyle: { color: theme.series[0] },
          areaStyle: { color: theme.series[0], opacity: 0.12 },
        },
      ],
    };
  };

  return (
    <div className="space-y-2">
      <Chart
        ariaLabel={`近 ${MONTH_COUNT} 個月每月收支長條圖與月底淨資產折線圖`}
        className="h-52"
        currency={currency}
        buildOption={buildOption}
      />
      <p aria-label="本月收支" className="flex flex-wrap justify-center gap-x-4 text-sm">
        <span className="text-muted-foreground">
          {year} 年 {monthNumber} 月
        </span>
        <span>
          支出 <Money amount={current.expense} currency={currency} tone="expense" />
        </span>
        <span>
          收入 <Money amount={current.income} currency={currency} tone="income" />
        </span>
      </p>
    </div>
  );
}
