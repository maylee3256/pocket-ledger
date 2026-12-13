"use client";

import { useEffect, useState } from "react";
import { Undo2 } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { canRecordRefund, refundsOf } from "@/project-library/dataTransfer/refunds";
import type { CurrencyCode, Transaction } from "@/project-library/interface/ledger";
import { RefundSheet } from "./RefundSheet";

/**
 * T12：修改支出時，記帳表單裡的「退款」區塊（TransactionForm 只放一行掛載點）。
 * 顯示這筆已退多少、各筆退款，按「記退款」開 RefundSheet（疊在記帳表單上面）；點已記的退款可修改。
 * 不是支出（或還在新增）時不顯示。退款清單自己讀，記帳表單不必多傳資料。
 */
export function RefundButton({
  transaction,
}: {
  /** 修改中的交易（資料庫裡的原樣）；新增時是 undefined */
  transaction?: Transaction;
}) {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [refunds, setRefunds] = useState<Transaction[]>();
  // 退款幣別跟原支出存檔時的帳戶相同（不是表單裡正在改的帳戶）
  const [currency, setCurrency] = useState<CurrencyCode>(appConfig.defaultCurrency);
  const [sheet, setSheet] = useState<{ key: number; refund?: Transaction }>();
  const [open, setOpen] = useState(false);
  const enabled = !!transaction && canRecordRefund(transaction);
  const originalId = transaction?.id;
  const accountId = transaction?.accountId;

  useEffect(() => {
    if (!enabled || !originalId) return;
    let cancelled = false;
    Promise.all([source.listTransactions(), source.listAccounts()])
      .then(([list, accounts]) => {
        if (cancelled) return;
        setRefunds(refundsOf(originalId, list));
        const found = accounts.find((a) => a.id === accountId)?.currency;
        if (found) setCurrency(found);
      })
      .catch((e: unknown) => console.error("讀取退款失敗", e));
    return () => {
      cancelled = true;
    };
  }, [enabled, originalId, accountId, source, revision]);

  if (!enabled || !transaction) return null;
  const refunded = (refunds ?? []).reduce((s, t) => s + t.amount, 0);
  const full = refunded >= transaction.amount;

  function openSheet(refund?: Transaction) {
    setSheet((s) => ({ key: (s?.key ?? 0) + 1, refund }));
    setOpen(true);
  }

  return (
    <section aria-labelledby="tx-refund-label" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="tx-refund-label" className="text-sm font-medium">
          退款
        </h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={full}
          onClick={() => openSheet()}
        >
          <Undo2 aria-hidden />
          {full ? "已全額退款" : "記退款"}
        </Button>
      </div>
      {refunds && refunds.length > 0 && (
        <ul className="divide-y rounded-lg border text-sm">
          {refunds.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => openSheet(r)}
                aria-label={`修改 ${r.date} 的退款`}
                className="flex w-full items-center gap-2 px-3 py-2 text-left"
              >
                <span className="text-muted-foreground tabular-nums">
                  {r.date.replaceAll("-", "/")}
                </span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{r.note}</span>
                <Money amount={r.amount} currency={currency} tone="income" showPlus />
              </button>
            </li>
          ))}
        </ul>
      )}
      {sheet && (
        <RefundSheet
          key={sheet.key}
          open={open}
          onOpenChange={setOpen}
          original={transaction}
          refund={sheet.refund}
        />
      )}
    </section>
  );
}
