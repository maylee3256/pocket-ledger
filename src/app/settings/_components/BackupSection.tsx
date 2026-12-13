"use client";

import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { DatabaseBackup, FileUp } from "lucide-react";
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
import { readCustomReports } from "@/project-library/fetcher/reportStorage";
import { CsvExportRow } from "./CsvExportRow";
import { PendingSaveBar } from "./PendingSaveBar";
import { RestoreBackupDialog, type SelectedBackup } from "./RestoreBackupDialog";
import { useFileExport } from "./useFileExport";

/**
 * 設定頁「備份與匯出」：D01 JSON 備份與還原、D03 交易明細 CSV。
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
        const text = serializeBackup({ ...backup, customReports: readCustomReports() });
        return new File([text], backupFileName(backup.exportedAt), { type: BACKUP_FILE_MIME });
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
    // id 給首頁備份提醒（D02）的「立即備份」錨點；scroll-mt 避開 sticky 標題列
    <section id="backup" className="scroll-mt-[calc(4rem+env(safe-area-inset-top))] space-y-2 p-4">
      <h2 className="text-sm font-medium">備份與匯出</h2>
      <div className="divide-y rounded-lg border text-sm">
        <Row
          icon={<DatabaseBackup className="size-5 text-primary" aria-hidden />}
          title="JSON 備份"
          description={`上次備份：${formatBackupTime(lastBackupAt)}`}
        >
          <Button
            size="sm"
            aria-label="匯出 JSON 備份"
            disabled={exporter.busy}
            onClick={handleExport}
          >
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
        <CsvExportRow />
      </div>

      <PendingSaveBar exporter={exporter} />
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
