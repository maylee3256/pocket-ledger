"use client";

import { useEffect, useState } from "react";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import type { ID, Transaction } from "@/project-library/interface/ledger";

/**
 * T12：列表上的退款要標出「是哪一筆的退款」，需要原支出的日期與備註。
 * 原支出可能不在目前列表的期間內（11 月買、12 月退），所以另外讀。
 * 列表裡沒有退款時不讀任何資料（多數月份都是這樣），有才讀一次全部交易再挑出原支出。
 */
export function useRefundOriginals(
  transactions: readonly Pick<Transaction, "refundOfId">[],
): ReadonlyMap<ID, Transaction> {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const key = [...new Set(transactions.map((t) => t.refundOfId).filter((id) => !!id))]
    .sort()
    .join("|");
  const [originals, setOriginals] = useState<ReadonlyMap<ID, Transaction>>(new Map());

  useEffect(() => {
    if (!key) return;
    const ids = new Set(key.split("|"));
    let cancelled = false;
    source
      .listTransactions()
      .then((list) => {
        if (!cancelled)
          setOriginals(new Map(list.filter((t) => ids.has(t.id)).map((t) => [t.id, t])));
      })
      .catch((e: unknown) => console.error("讀取退款的原支出失敗", e));
    return () => {
      cancelled = true;
    };
  }, [key, source, revision]);

  return originals;
}
