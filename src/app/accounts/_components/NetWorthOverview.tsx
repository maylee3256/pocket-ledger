import { Money } from "@/components/Money/Money";
import type {
  ForeignNetWorthTotals,
  NetWorthSummary,
} from "@/project-library/dataTransfer/netWorth";

/**
 * 帳戶頁上方的淨資產總覽。規則見 dataTransfer/netWorth.ts：
 * 主幣別一張卡，有匯率的外幣（T13）已換算併入；卡片下方各外幣列一行，顯示自身幣別金額、
 * 用的匯率與約當主幣別；缺匯率的外幣標示「未計入」，並提示到帳戶設定估值匯率。
 */
export function NetWorthOverview({ summary }: { summary: NetWorthSummary }) {
  const { primary, foreign } = summary;
  const missing = foreign.filter((f) => !f.converted);
  return (
    <section
      aria-label="淨資產總覽"
      className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4"
    >
      <div>
        <p className="text-xs text-muted-foreground">淨資產（{primary.currency}）</p>
        <Money
          amount={primary.netWorth}
          currency={primary.currency}
          tone="signed"
          className="block text-2xl font-semibold"
        />
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">資產</dt>
          <dd>
            <Money amount={primary.assets} currency={primary.currency} className="font-medium" />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">負債</dt>
          <dd>
            <Money
              amount={primary.liabilities}
              currency={primary.currency}
              className="font-medium"
            />
          </dd>
        </div>
      </dl>
      {foreign.length > 0 && (
        <div className="space-y-1 border-t border-primary/20 pt-3">
          <p className="text-xs text-muted-foreground">
            外幣依目前匯率換算併入上方數字（帳戶設定的估值匯率，沒設就用最近一筆交易的匯率）
          </p>
          <ul aria-label="外幣小計" className="space-y-1 text-sm">
            {foreign.map((totals) => (
              <ForeignRow
                key={totals.currency}
                totals={totals}
                primaryCurrency={primary.currency}
              />
            ))}
          </ul>
          {missing.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {missing.map((f) => f.currency).join("、")}{" "}
              缺匯率，未計入上方數字。可在該帳戶設定估值匯率，或記一筆該幣別的交易。
            </p>
          )}
        </div>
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
            （負債 <Money amount={totals.liabilities} currency={totals.currency} />）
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
