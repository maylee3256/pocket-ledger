"use client";

import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { DatabaseBackup, FileUp, Share } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { useLastBackupAt } from "@/project-library/contexts/useLastBackupAt";
import {
  BACKUP_FILE_MIME,
  backupFileName,
  formatBackupTime,
  parseBackupFile,
  serializeBackup,
} from "@/project-library/dataTransfer/backupFile";
import { writeLastBackupAt } from "@/project-library/fetcher/backupHistory";
import { RestoreBackupDialog, type SelectedBackup } from "./RestoreBackupDialog";
import { useFileExport } from "./useFileExport";

/**
 * 設定頁「備份與匯出」（D01 JSON 備份與還原）。
 * iOS 可能清除網站資料，備份檔是唯一的保命手段，所以放在設定頁上方、按鈕要明顯。
 */
export function BackupSection() {
  const { source } = useLedgerSource();
  const lastBackupAt = useLastBackupAt();
  const exporter = useFileExport();
  const fileInput = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<SelectedBackup | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  function handleExport() {
    void exporter.run(
      async () => {
        const backup = await source.exportAll();
        return new File([serializeBackup(backup)], backupFileName(backup.exportedAt), {
          type: BACKUP_FILE_MIME,
        });
      },
      () => writeLastBackupAt(Date.now()),
    );
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // 清掉選取，同一個檔案改完再選一次也會觸發 change
    e.target.value = "";
    if (!file) return;
    setReadError(null);
    try {
      setSelected({ fileName: file.name, parsed: parseBackupFile(await file.text()) });
    } catch (error) {
      // 訊息可能自帶句號，去掉再接後半句
      const message = (error instanceof Error ? error.message : String(error)).replace(/。$/, "");
      setReadError(`無法讀取「${file.name}」：${message}。目前資料沒有變更。`);
    }
  }

  return (
    <section className="space-y-2 p-4">
      <h2 className="text-sm font-medium">備份與匯出</h2>
      <div className="divide-y rounded-lg border text-sm">
        <Row
          icon={<DatabaseBackup className="size-5 text-primary" aria-hidden />}
          title="JSON 備份"
          description={`上次備份：${formatBackupTime(lastBackupAt)}`}
        >
          <Button size="sm" disabled={exporter.busy} onClick={handleExport}>
            {exporter.busy ? "準備中…" : "匯出"}
          </Button>
        </Row>
        <Row
          icon={<FileUp className="size-5 text-primary" aria-hidden />}
          title="從備份檔還原"
          description="會覆蓋目前所有資料，還原前會再確認"
        >
          <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
            選擇檔案
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            tabIndex={-1}
            aria-label="選擇備份檔"
            onChange={handleFileChange}
          />
        </Row>
      </div>

      {exporter.pending && (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2 text-sm">
          <span className="min-w-0 break-all">已準備好 {exporter.pending.name}</span>
          <span className="flex shrink-0 gap-1">
            <Button size="sm" variant="ghost" onClick={exporter.dismiss}>
              取消
            </Button>
            <Button size="sm" onClick={exporter.retry}>
              <Share aria-hidden />
              儲存
            </Button>
          </span>
        </div>
      )}
      {(exporter.error || readError) && (
        <p role="alert" className="text-sm text-destructive">
          {exporter.error ? `匯出失敗：${exporter.error}` : readError}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        匯出後在分享選單選「儲存到檔案」，存到 iCloud 雲碟或「我的
        iPhone」。資料被清除或換手機時用這個檔案還原。
      </p>

      {selected && <RestoreBackupDialog selected={selected} onClose={() => setSelected(null)} />}
    </section>
  );
}

function Row({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 px-3 py-3">
      {icon}
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        <p className="text-xs text-muted-foreground tabular-nums">{description}</p>
      </div>
      {children}
    </div>
  );
}
