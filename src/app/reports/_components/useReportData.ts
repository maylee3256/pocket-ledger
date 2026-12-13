"use client";

import { useEffect, useState } from "react";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  filterReportTransactions,
  type OpenRange,
  type ReportFilter,
} from "@/project-library/dataTransfer/customReport";
import type {
  Account,
  Category,
  Project,
  Tag,
  Transaction,
} from "@/project-library/interface/ledger";

export interface ReportData {
  range: OpenRange;
  /** 期間內且符合篩選的交易 */
  transactions: Transaction[];
  accounts: Account[];
  categories: Category[];
  tags: Tag[];
  projects: Project[];
}

/** 讀期間內的資料並套用篩選。換期間時先回 undefined，避免標題與數字對不上 */
export function useReportData(
  { from, to }: OpenRange,
  filter: ReportFilter,
): ReportData | undefined {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<ReportData & { key: string }>();
  const key = `${from ?? ""}/${to ?? ""}`;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      source.listTransactions({ from, to }),
      source.listAccounts(),
      source.listCategories(),
      source.listTags(),
      source.listProjects(),
    ])
      .then(([transactions, accounts, categories, tags, projects]) => {
        if (cancelled) return;
        const range = { from, to };
        setLoaded({ key, range, transactions, accounts, categories, tags, projects });
      })
      .catch((e: unknown) => console.error("讀取報表資料失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision, from, to, key]);

  if (loaded?.key !== key) return undefined;
  return {
    ...loaded,
    transactions: filterReportTransactions(loaded.transactions, filter, loaded.categories),
  };
}
