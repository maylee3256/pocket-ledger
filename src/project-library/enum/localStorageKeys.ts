/** localStorage key 集中管理；只放使用者偏好，帳目資料放 IndexedDB。 */
export const LOCAL_STORAGE_KEYS = {
  themeMode: "pocket-ledger:theme-mode",
  accentColor: "pocket-ledger:accent-color",
  lastBackupAt: "pocket-ledger:last-backup-at",
  /** A02 帳戶頁收合中的群組 key（JSON 字串陣列；未分組為空字串） */
  collapsedAccountGroups: "pocket-ledger:collapsed-account-groups",
} as const;
