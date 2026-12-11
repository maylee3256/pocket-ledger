/** localStorage key 集中管理；只放使用者偏好，帳目資料放 IndexedDB。 */
export const LOCAL_STORAGE_KEYS = {
  themeMode: "pocket-ledger:theme-mode",
  lastBackupAt: "pocket-ledger:last-backup-at",
} as const;
