import { Money } from "@/components/Money/Money";
import type { NetWorthSummary, NetWorthTotals } from "@/project-library/dataTransfer/netWorth";

/**
 * 帳戶頁上方的淨資產總覽。規則見 dataTransfer/netWorth.ts：
 * 主幣別一張卡；外幣在 T13 匯率之前不換算，於卡片下方各列一行小計。
 */
export function NetWorthOverview({ summary }: { summary: NetWorthSummary }) {
  const { primary, foreign } = summary;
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
          <p className="text-xs text-muted-foreground">外幣未換算，不含在上方數字</p>
          <ul aria-label="外幣小計" className="space-y-1 text-sm">
            {foreign.map((totals) => (
              <ForeignRow key={totals.currency} totals={totals} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function ForeignRow({ totals }: { totals: NetWorthTotals }) {
  return (
    <li className="flex items-baseline justify-between gap-2">
      <span className="text-muted-foreground">{totals.currency}</span>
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
      </span>
    </li>
  );
}
