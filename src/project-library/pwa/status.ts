import { CACHE_PREFIX } from "./precache";

/** SW 狀態；disabled-dev 是開發模式刻意不註冊。 */
export type ServiceWorkerState =
  "unsupported" | "disabled-dev" | "unregistered" | "installing" | "waiting" | "active";

export type PwaStatus = {
  /** 是否從主畫面圖示開啟（主畫面版與 Safari 的資料彼此獨立） */
  standalone: boolean;
  /** null = 瀏覽器不支援 StorageManager */
  persisted: boolean | null;
  usage: number | null;
  quota: number | null;
  serviceWorker: ServiceWorkerState;
  /** 目前頁面是否已由 SW 接管（接管後重新整理才走離線快取） */
  controlled: boolean;
  /** 目前離線快取的版本號 */
  cacheVersion: string | null;
};

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** 位元組轉成好讀的字串，例如 1536 → "1.5 KB"。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** exponent;
  const digits = exponent === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[exponent]}`;
}

/** 用量文字，例如 "1.5 MB / 2.0 GB（0.1%）"；不支援時回 null。 */
export function formatUsage(usage: number | null, quota: number | null): string | null {
  if (usage == null || quota == null) return null;
  const percent = quota > 0 ? (usage / quota) * 100 : 0;
  const percentText = percent > 0 && percent < 0.1 ? "<0.1" : percent.toFixed(1);
  return `${formatBytes(usage)} / ${formatBytes(quota)}（${percentText}%）`;
}

export function describeServiceWorker(state: ServiceWorkerState, controlled: boolean): string {
  switch (state) {
    case "unsupported":
      return "此瀏覽器不支援";
    case "disabled-dev":
      return "開發模式不啟用";
    case "unregistered":
      return "尚未註冊";
    case "installing":
      return "下載離線檔案中";
    case "waiting":
      return "新版本待啟用";
    case "active":
      return controlled ? "已啟用，可離線開啟" : "已安裝，重新開啟後生效";
  }
}

/** 由 registration 的三個欄位判斷狀態；有 installing 代表正在更新，優先顯示。 */
export function serviceWorkerStateFrom(
  registration: {
    installing: unknown;
    waiting: unknown;
    active: unknown;
  } | null,
): ServiceWorkerState {
  if (!registration) return "unregistered";
  if (registration.installing) return "installing";
  if (registration.waiting) return "waiting";
  if (registration.active) return "active";
  return "unregistered";
}

/** 從 caches.keys() 找出本 App 目前的快取版本。 */
export function cacheVersionFrom(cacheKeys: string[]): string | null {
  const key = cacheKeys.find((k) => k.startsWith(CACHE_PREFIX));
  return key ? key.slice(CACHE_PREFIX.length) : null;
}
