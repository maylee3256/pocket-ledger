/** localStorage key 集中管理；只放使用者偏好，帳目資料放 IndexedDB。 */
export const LOCAL_STORAGE_KEYS = {
  themeMode: "pocket-ledger:theme-mode",
  accentColor: "pocket-ledger:accent-color",
  lastBackupAt: "pocket-ledger:last-backup-at",
  /** S03 隱藏金額；"1" 為隱藏，其他（含沒設）為顯示 */
  hideAmounts: "pocket-ledger:hide-amounts",
} as const;
