import { env } from "./env";

/** App 層級設定。開關一律來自 env，不在這裡寫死。 */
export const appConfig = {
  appName: env.NEXT_PUBLIC_APP_NAME,
  basePath: env.NEXT_PUBLIC_BASE_PATH,
  /** 金額顯示的預設幣別 */
  defaultCurrency: "TWD",
  /** 提醒匯出備份的間隔天數（iOS 可能清除網站資料，見 docs/plan.md） */
  backupReminderDays: 7,
} as const;

/** public/ 下的檔案在 basePath 底下，manifest、icon 這類不經過 <Link> 的路徑要自己加。 */
export function withBasePath(path: `/${string}`) {
  return `${appConfig.basePath}${path}`;
}
