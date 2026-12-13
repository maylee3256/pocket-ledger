"use client";

import { FileSpreadsheet } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import { appConfig } from "@/project-library/config/appConfig";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { CSV_MIME } from "@/project-library/dataTransfer/csv";
import {
  buildTransactionsCsv,
  csvRangeQuery,
  transactionsCsvFileName,
} from "@/project-library/dataTransfer/csvExport";
import { PendingSaveBar } from "./PendingSaveBar";
import { useFileExport } from "./useFileExport";

/** 設定頁備份區塊中的「交易明細 CSV」（D03）。CSV 只給試算表看，不能拿來還原。 */
export function CsvExportRow() {
  const { source } = useLedgerSource();
  const exporter = useFileExport();

  function handleExport() {
    void exporter.run(async () => {
      const [transactions, accounts, categories, tags] = await Promise.all([
        source.listTransactions(csvRangeQuery()),
        source.listAccounts(),
        source.listCategories(),
        source.listTags(),
      ]);
      if (transactions.length === 0) {
        throw new Error("還沒有任何交易");
      }
      const csv = buildTransactionsCsv({
        transactions,
        accounts,
        categories,
        tags,
        defaultCurrency: appConfig.defaultCurrency,
      });
      return new File([csv], transactionsCsvFileName(Date.now()), { type: CSV_MIME });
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
      <PendingSaveBar exporter={exporter} />
      {exporter.error && (
        <p role="alert" className="text-destructive">
          {exporter.error}
        </p>
      )}
    </div>
  );
}
