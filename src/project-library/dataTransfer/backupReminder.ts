import dayjs from "dayjs";

/**
 * D02 備份提醒的判斷規則（純函式，畫面只負責顯示）。
 *
 * 規則：
 * 1. 有備份紀錄：距今「超過」thresholdDays 天才提醒；剛好等於門檻（例如整整 7×24 小時）還不提醒。
 * 2. 從未備份（null）：資料庫裡已有交易才提醒。預設資料只有帳戶與分類、沒有交易，
 *    所以剛安裝不會跳提醒；記下第一筆後就提醒，因為從這一刻起才有會遺失的東西。
 * 3. 備份時間在未來（使用者把時鐘往回調過）：算不出真正隔了多久，一律提醒重新備份，
 *    避免時鐘被往後調過一次後，提醒要等到時間「追上」才會出現。
 *    容許 FUTURE_TOLERANCE_MS 的誤差，系統校時的小幅跳動不會讓剛備份完就跳提醒。
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export type BackupReminder =
  | { show: false }
  | { show: true; reason: "never" }
  | { show: true; reason: "overdue"; daysSince: number }
  | { show: true; reason: "clockSkew" };

export interface BackupReminderInput {
  /** 最後備份時間（epoch 毫秒），沒有紀錄為 null */
  lastBackupAt: number | null;
  now: number;
  thresholdDays: number;
  /** 資料庫裡是否已有交易；只在從未備份時使用 */
  hasTransactions: boolean;
}

export function evaluateBackupReminder({
  lastBackupAt,
  now,
  thresholdDays,
  hasTransactions,
}: BackupReminderInput): BackupReminder {
  if (lastBackupAt == null)
    return hasTransactions ? { show: true, reason: "never" } : { show: false };
  const elapsed = now - lastBackupAt;
  if (elapsed < -FUTURE_TOLERANCE_MS) return { show: true, reason: "clockSkew" };
  if (elapsed > thresholdDays * DAY_MS) {
    return { show: true, reason: "overdue", daysSince: Math.floor(elapsed / DAY_MS) };
  }
  return { show: false };
}

/**
 * 「稍後提醒」隱藏到隔天 00:00（本地時間），不提供永久關閉。
 */
export function snoozeUntilTomorrow(now: number): number {
  return dayjs(now).add(1, "day").startOf("day").valueOf();
}

/**
 * 稍後提醒是否仍有效。隔天 00:00 距離任何時刻都不超過一天（含日光節約多出的一小時），
 * 超過就代表時鐘被往回調過或值被竄改，視為無效，避免提醒被變相永久關閉。
 */
export function isSnoozeActive(snoozeUntil: number | null, now: number): boolean {
  if (snoozeUntil == null) return false;
  const remaining = snoozeUntil - now;
  return remaining > 0 && remaining <= DAY_MS + 60 * 60 * 1000;
}

/** 卡片標題文字 */
export function describeBackupReminder(reminder: Extract<BackupReminder, { show: true }>): string {
  switch (reminder.reason) {
    case "never":
      return "還沒有備份過帳本";
    case "overdue":
      return `已經 ${reminder.daysSince} 天沒有備份`;
    case "clockSkew":
      return "上次備份時間晚於目前時間，建議重新備份";
  }
}
