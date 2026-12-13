"use client";

import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { useToast } from "@/components/Toast/ToastProvider";
import { Button } from "@/libs/design-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/libs/design-system/components/dialog";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import {
  BACKUP_TABLE_LABELS,
  formatBackupTime,
  summarizeBackup,
  type BackupSummary,
  type ParsedBackupFile,
} from "@/project-library/dataTransfer/backupFile";
import {
  LEDGER_BACKUP_FORMAT_VERSION,
  LEDGER_TABLES,
} from "@/project-library/fetcher/ledgerSchema";
import { readCustomReports, writeCustomReports } from "@/project-library/fetcher/reportStorage";

export interface SelectedBackup {
  fileName: string;
  parsed: ParsedBackupFile;
}

/**
 * 還原備份的確認流程：摘要與覆蓋警告 → 二次確認 → importAll。
 * 檔案在開啟前已通過 parseBackupFile 檢查；importAll 仍可能失敗（例如寫入錯誤），
 * 失敗時資料庫交易會回滾，畫面只顯示錯誤、不關閉。
 */
export function RestoreBackupDialog({
  selected,
  onClose,
}: {
  selected: SelectedBackup;
  onClose: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const toast = useToast();
  const [step, setStep] = useState<"summary" | "confirm">("summary");
  const [current, setCurrent] = useState<BackupSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { summary, fileFormatVersion, customReports } = selected.parsed;
  const exportedAt = formatBackupTime(summary.exportedAt);

  // 讀目前資料的筆數，讓使用者看得出覆蓋後會少掉什麼
  useEffect(() => {
    let cancelled = false;
    source
      .exportAll()
      .then((backup) => !cancelled && setCurrent(summarizeBackup(backup)))
      .catch((e) => console.error("讀取目前資料失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source]);

  async function handleRestore() {
    setBusy(true);
    setError(null);
    try {
      await source.importAll(selected.parsed.raw);
      // 帳目還原成功才換報表，篩選條件裡的 id 才對得上
      if (customReports) writeCustomReports(customReports);
      notifyChanged();
      toast.show({ message: `已還原備份（交易 ${summary.counts.transactions} 筆）` });
      onClose();
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e)).replace(/。$/, "");
      setError(`${message}。目前資料沒有變更。`);
      setStep("summary");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{step === "summary" ? "還原備份" : "確定覆蓋目前資料？"}</DialogTitle>
          <DialogDescription className="break-all">{selected.fileName}</DialogDescription>
        </DialogHeader>

        {step === "summary" ? (
          <>
            <dl className="divide-y rounded-lg border">
              <div className="flex justify-between gap-4 px-3 py-2">
                <dt className="text-muted-foreground">匯出時間</dt>
                <dd className="tabular-nums">{exportedAt}</dd>
              </div>
              <div className="flex justify-between gap-4 px-3 py-2">
                <dt className="text-muted-foreground">格式版本</dt>
                <dd>
                  v{fileFormatVersion}
                  {fileFormatVersion < LEDGER_BACKUP_FORMAT_VERSION && "（還原時自動升級）"}
                </dd>
              </div>
            </dl>
            <table className="w-full text-left">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 font-normal">項目</th>
                  <th className="py-1 text-right font-normal">備份檔</th>
                  <th className="py-1 text-right font-normal">目前</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {LEDGER_TABLES.map((table) => (
                  <tr key={table} className="border-t">
                    <td className="py-1">{BACKUP_TABLE_LABELS[table]}</td>
                    <td className="py-1 text-right">{summary.counts[table]}</td>
                    <td className="py-1 text-right text-muted-foreground">
                      {current ? current.counts[table] : "…"}
                    </td>
                  </tr>
                ))}
                <tr className="border-t">
                  <td className="py-1">自訂報表</td>
                  <td className="py-1 text-right">{customReports?.length ?? "未包含"}</td>
                  <td className="py-1 text-right text-muted-foreground">
                    {readCustomReports().length}
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                還原會刪除這台裝置上目前所有帳目，換成這份備份的內容，無法復原。目前資料若還需要，請先匯出備份。
              </span>
            </p>
          </>
        ) : (
          <p>
            目前的帳目會被 {exportedAt} 的備份完整取代（交易 {summary.counts.transactions}{" "}
            筆）。這個動作無法復原。
          </p>
        )}

        {error && (
          <p role="alert" className="text-destructive">
            還原失敗：{error}
          </p>
        )}

        <DialogFooter>
          {step === "summary" ? (
            <>
              <Button variant="outline" onClick={onClose}>
                取消
              </Button>
              <Button variant="destructive" onClick={() => setStep("confirm")}>
                繼續還原
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setStep("summary")}>
                返回
              </Button>
              <Button variant="destructive" disabled={busy} onClick={handleRestore}>
                {busy ? "還原中…" : "覆蓋並還原"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
