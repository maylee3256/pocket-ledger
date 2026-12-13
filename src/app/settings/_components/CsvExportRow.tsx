"use client";

import { useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import { appConfig } from "@/project-library/config/appConfig";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { useLedgerUIStore } from "@/project-library/contexts/zustand/LedgerUIStoreContext";
import { CSV_MIME } from "@/project-library/dataTransfer/csv";
import {
  buildTransactionsCsv,
  csvRangeQuery,
  transactionsCsvFileName,
  type TransactionsCsvRange,
} from "@/project-library/dataTransfer/csvExport";
import { PendingSaveBar } from "./PendingSaveBar";
import { useFileExport } from "./useFileExport";

/** 匯出範圍：預設單月（明細頁目前的月份），也可以一次匯出全部 */
type RangeKind = TransactionsCsvRange["kind"];

const RANGE_OPTIONS: { value: RangeKind; label: string }[] = [
  { value: "month", label: "單月" },
  { value: "all", label: "全部" },
];

/** 設定頁備份區塊中的「交易明細 CSV」（D03）。CSV 只給試算表看，不能拿來還原。 */
export function CsvExportRow() {
  const { source } = useLedgerSource();
  const storeMonth = useLedgerUIStore((s) => s.month);
  const exporter = useFileExport();
  const [kind, setKind] = useState<RangeKind>("month");
  // null 代表沒改過，跟著明細頁的月份
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const month = pickedMonth ?? storeMonth;
  const range: TransactionsCsvRange = kind === "all" ? { kind } : { kind, month };

  function handleExport() {
    void exporter.run(async () => {
      const [transactions, accounts, categories, tags] = await Promise.all([
        source.listTransactions(csvRangeQuery(range)),
        source.listAccounts(),
        source.listCategories(),
        source.listTags(),
      ]);
      if (transactions.length === 0) {
        throw new Error(kind === "all" ? "還沒有任何交易" : `${month} 沒有交易`);
      }
      const csv = buildTransactionsCsv({
        transactions,
        accounts,
        categories,
        tags,
        defaultCurrency: appConfig.defaultCurrency,
      });
      return new File([csv], transactionsCsvFileName(range, Date.now()), { type: CSV_MIME });
    });
  }

  return (
    <div className="space-y-3 px-3 py-3">
      <div className="flex items-center gap-3">
        <FileSpreadsheet className="size-5 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">交易明細 CSV</p>
          <p className="text-xs text-muted-foreground">給 Excel、Numbers 查看，不能用來還原</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          aria-label="匯出交易明細 CSV"
          disabled={exporter.busy}
          onClick={handleExport}
        >
          {exporter.busy ? "準備中…" : "匯出"}
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <div role="group" aria-label="匯出範圍" className="grid shrink-0 grid-cols-2 gap-1">
          {RANGE_OPTIONS.map((o) => (
            <Button
              key={o.value}
              size="sm"
              variant={kind === o.value ? "secondary" : "ghost"}
              aria-pressed={kind === o.value}
              onClick={() => setKind(o.value)}
            >
              {o.label}
            </Button>
          ))}
        </div>
        {kind === "month" && (
          <input
            type="month"
            aria-label="匯出月份"
            value={month}
            onChange={(e) => e.target.value && setPickedMonth(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2 text-base tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
          />
        )}
      </div>
      <PendingSaveBar exporter={exporter} />
      {exporter.error && (
        <p role="alert" className="text-destructive">
          {exporter.error}
        </p>
      )}
    </div>
  );
}
