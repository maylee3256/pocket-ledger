"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { DatabaseBackup } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { useLastBackupAt } from "@/project-library/contexts/useLastBackupAt";
import { formatBackupTime } from "@/project-library/dataTransfer/backupFile";
import {
  describeBackupReminder,
  evaluateBackupReminder,
  isSnoozeActive,
  snoozeUntilTomorrow,
} from "@/project-library/dataTransfer/backupReminder";
import {
  readBackupReminderSnooze,
  subscribeBackupReminderSnooze,
  writeBackupReminderSnooze,
} from "@/project-library/fetcher/backupReminderSnooze";

/** 主畫面 App 常常整天掛在背景，「現在」要定期更新，跨過門檻或過了午夜才會重新判斷 */
const CLOCK_REFRESH_MS = 60 * 1000;

/**
 * D02 首頁備份提醒。規則見 dataTransfer/backupReminder.ts。
 * 「立即備份」導到設定頁備份區塊（#backup），由使用者在那裡按匯出：
 * 匯出流程（Web Share、iOS 需要再點一次的儲存列）都在 BackupSection，不在首頁複製一份。
 * 匯出成功後 useLastBackupAt 會更新，回到首頁時卡片已經不見，不需重新整理。
 * 「稍後提醒」只隱藏到隔天，不提供永久關閉。
 */
export function BackupReminder() {
  const lastBackupAt = useLastBackupAt();
  const snoozeUntil = useSyncExternalStore(
    subscribeBackupReminderSnooze,
    readBackupReminderSnooze,
    () => null,
  );
  const now = useNow();
  const hasTransactions = useHasTransactions(lastBackupAt == null);

  // 靜態輸出與第一次 render 時 now 還是 null，不顯示，避免 hydrate 前後畫面不一致
  if (now == null) return null;
  if (lastBackupAt == null && hasTransactions === undefined) return null;
  const reminder = evaluateBackupReminder({
    lastBackupAt,
    now,
    thresholdDays: appConfig.backupReminderDays,
    hasTransactions: hasTransactions ?? false,
  });
  if (!reminder.show || isSnoozeActive(snoozeUntil, now)) return null;

  return (
    <section
      aria-label="備份提醒"
      className="space-y-3 rounded-xl border border-primary/40 bg-primary/5 p-3"
    >
      <div className="flex gap-3">
        <DatabaseBackup className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium">{describeBackupReminder(reminder)}</p>
          <p className="text-xs text-muted-foreground">
            帳目只存在這支手機上，iOS 可能在空間不足或久未開啟時清除 App
            資料。匯出備份檔存到「檔案」App，資料不見時才能還原。
          </p>
          {lastBackupAt != null && (
            <p className="text-xs text-muted-foreground tabular-nums">
              上次備份：{formatBackupTime(lastBackupAt)}
            </p>
          )}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => writeBackupReminderSnooze(snoozeUntilTomorrow(Date.now()))}
        >
          稍後提醒
        </Button>
        <Button size="sm" asChild>
          <Link href="/settings#backup">立即備份</Link>
        </Button>
      </div>
    </section>
  );
}

/** 目前時間：掛載後才有值，之後每分鐘與 App 回到前景時更新 */
function useNow(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, CLOCK_REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return now;
}

/**
 * 資料庫裡有沒有交易；只在從未備份時才需要（決定剛安裝要不要提醒），其他情況不查。
 * LedgerSource 沒有計數查詢，這裡讀全部交易只取長度；只發生在從未備份的期間，資料量還小。
 * 交易新增或刪除會讓 revision 改變，跟著重查。
 */
function useHasTransactions(enabled: boolean): boolean | undefined {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [has, setHas] = useState<boolean>();
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    source
      .listTransactions()
      .then((txs) => {
        if (!cancelled) setHas(txs.length > 0);
      })
      .catch((e: unknown) => console.error("讀取交易筆數失敗", e));
    return () => {
      cancelled = true;
    };
  }, [enabled, source, revision]);
  // 換 revision 後重查期間沿用舊結果，卡片不會閃一下
  return has;
}
