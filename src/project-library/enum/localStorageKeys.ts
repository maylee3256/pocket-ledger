/** localStorage key 集中管理；只放使用者偏好，帳目資料放 IndexedDB。 */
export const LOCAL_STORAGE_KEYS = {
  themeMode: "pocket-ledger:theme-mode",
  accentColor: "pocket-ledger:accent-color",
  lastBackupAt: "pocket-ledger:last-backup-at",
  /** D02「稍後提醒」隱藏到的時間（epoch 毫秒） */
  backupReminderSnoozeUntil: "pocket-ledger:backup-reminder-snooze-until",
} as const;
