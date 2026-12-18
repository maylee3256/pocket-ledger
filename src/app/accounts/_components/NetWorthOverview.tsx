import { Money } from "@/components/Money/Money";
import type { ReactNode } from "react";
import type {
  ForeignNetWorthTotals,
  NetWorthSummary,
} from "@/project-library/dataTransfer/netWorth";

/**
 * 帳戶頁上方的淨資產總覽。規則見 dataTransfer/netWorth.ts：
 * 置中顯示淨資產、總資產、總負債，有匯率的外幣（T13）已換算併入；children 放走勢圖。
 * 各外幣的自身幣別金額與匯率收在「外幣明細」；缺匯率的外幣一律在外面提示「未計入」。
 */
export function NetWorthOverview({
  summary,
  children,
}: {
  summary: NetWorthSummary;
  children?: ReactNode;
}) {
  const { primary, foreign } = summary;
  const missing = foreign.filter((f) => !f.converted);
  return (
    <section
      aria-label="淨資產總覽"
      className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4"
    >
      <div className="text-center">
        <p className="text-xs text-muted-foreground">淨資產（{primary.currency}）</p>
        <Money
          amount={primary.netWorth}
          currency={primary.currency}
          tone="signed"
          className="block text-3xl font-semibold"
        />
        <p className="mt-1 flex flex-wrap justify-center gap-x-4 text-sm">
          <span>
            <span className="text-muted-foreground">總資產 </span>
            <Money amount={primary.assets} currency={primary.currency} tone="income" />
          </span>
          <span>
            <span className="text-muted-foreground">總負債 </span>
            <Money amount={primary.liabilities} currency={primary.currency} tone="expense" />
          </span>
        </p>
      </div>
      {children}
      {missing.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {missing.map((f) => f.currency).join("、")}{" "}
          缺匯率，未計入上方數字。可在該帳戶設定估值匯率，或記一筆該幣別的交易。
        </p>
      )}
      {foreign.length > 0 && (
        <details className="border-t border-primary/20 pt-2">
          <summary className="cursor-pointer touch-manipulation py-1 text-xs text-primary">
            外幣明細
          </summary>
          <p className="text-xs text-muted-foreground">
            外幣依目前匯率換算併入上方數字（帳戶設定的估值匯率，沒設就用最近一筆交易的匯率）
          </p>
          <ul aria-label="外幣小計" className="mt-1 space-y-1 text-sm">
            {foreign.map((totals) => (
              <ForeignRow
                key={totals.currency}
                totals={totals}
                primaryCurrency={primary.currency}
              />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function ForeignRow({
  totals,
  primaryCurrency,
}: {
  totals: ForeignNetWorthTotals;
  primaryCurrency: string;
}) {
  return (
    <li className="flex items-baseline justify-between gap-2">
      <span className="text-muted-foreground">
        {totals.currency}
        {totals.rate && <span className="ml-1 text-xs">@ {totals.rate}</span>}
      </span>
      <span className="text-right">
        <Money
          amount={totals.netWorth}
          currency={totals.currency}
          tone="signed"
          className="font-medium"
        />
        {totals.liabilities > 0 && (
          <span className="ml-1 text-xs text-muted-foreground">
            （負債 <Money amount={totals.liabilities} currency={totals.currency} flow="out" />）
          </span>
        )}
        <span className="block text-xs text-muted-foreground">
          {totals.converted ? (
            <>
              ≈{" "}
              <Money amount={totals.converted.netWorth} currency={primaryCurrency} tone="signed" />
            </>
          ) : (
            "缺匯率・未計入"
          )}
        </span>
      </span>
    </li>
  );
}
