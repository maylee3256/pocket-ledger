"use client";

import { useState } from "react";
import { useToast } from "@/components/Toast/ToastProvider";
import { saveFile, ShareNeedsGestureError } from "@/project-library/pwa/fileTransfer";

interface PendingFile {
  file: File;
  onSaved?: () => void;
}

/**
 * 備份區塊各匯出按鈕共用的流程：產生檔案 → 分享或下載 → 提示結果。
 * Safari 若因為準備檔案太久拒絕開分享選單，保留檔案並顯示「儲存」按鈕，
 * 使用者再按一次時直接分享已準備好的檔案（不再等資料庫），就一定在點按授權時間內。
 */
export function useFileExport() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingFile | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function deliver({ file, onSaved }: PendingFile) {
    try {
      const result = await saveFile(file);
      setPending(null);
      if (result === "cancelled") {
        toast.show({ message: "已取消匯出" });
        return;
      }
      onSaved?.();
      toast.show({ message: result === "shared" ? `已匯出 ${file.name}` : `已下載 ${file.name}` });
    } catch (e) {
      if (e instanceof ShareNeedsGestureError) {
        setPending({ file, onSaved });
        return;
      }
      setPending(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** makeFile 只負責產生檔案；onSaved 在使用者沒有取消時呼叫（例如記錄備份時間） */
  async function run(makeFile: () => Promise<File>, onSaved?: () => void) {
    setBusy(true);
    setError(null);
    setPending(null);
    try {
      await deliver({ file: await makeFile(), onSaved });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return {
    busy,
    error,
    /** 等待使用者再按一次才能開分享選單的檔案 */
    pending: pending?.file ?? null,
    run,
    retry: () => {
      if (pending) void deliver(pending);
    },
    dismiss: () => setPending(null),
  };
}
