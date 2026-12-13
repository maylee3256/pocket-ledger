/** localStorage key 集中管理；只放使用者偏好，帳目資料放 IndexedDB。 */
export const LOCAL_STORAGE_KEYS = {
  themeMode: "pocket-ledger:theme-mode",
  lastBackupAt: "pocket-ledger:last-backup-at",
  /** S03 隱藏金額；"1" 為隱藏，其他（含沒設）為顯示 */
  hideAmounts: "pocket-ledger:hide-amounts",
  /** L03 首頁「列表／日曆」上次的選擇："calendar" 為日曆，其他（含沒設）為列表 */
  homeViewMode: "pocket-ledger:home-view-mode",
  /** A02 帳戶頁收合中的群組 key（JSON 字串陣列；未分組為空字串） */
  collapsedAccountGroups: "pocket-ledger:collapsed-account-groups",
  /** D02「稍後提醒」隱藏到的時間（epoch 毫秒） */
  backupReminderSnoozeUntil: "pocket-ledger:backup-reminder-snooze-until",
  /** X05 首頁預算提示按過「知道了」的 key（JSON 字串陣列，見 dataTransfer/budgets.ts 的 budgetAlertKey） */
  dismissedBudgetAlerts: "pocket-ledger:dismissed-budget-alerts",
  /** 自訂報表的定義（JSON，見 dataTransfer/customReport.ts） */
  customReports: "pocket-ledger:custom-reports",
  /** 報表頁上次看的報表 id */
  selectedReport: "pocket-ledger:selected-report",
} as const;
