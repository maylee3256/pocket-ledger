"use client";

import { useSyncExternalStore } from "react";
import { readLastBackupAt, subscribeLastBackupAt } from "../fetcher/backupHistory";

/**
 * 最後一次成功匯出備份的時間（epoch 毫秒），沒有紀錄回 null。
 * 設定頁備份區塊與 D02 首頁備份提醒共用；匯出成功後會自動更新。
 * 伺服器輸出（靜態 HTML）階段回 null，hydrate 後才讀 localStorage。
 */
export function useLastBackupAt(): number | null {
  return useSyncExternalStore(subscribeLastBackupAt, readLastBackupAt, () => null);
}
