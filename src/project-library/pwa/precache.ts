/**
 * Service Worker 的路徑與預先快取清單（純函式）。
 *
 * 這個檔同時被瀏覽器端（註冊 SW）與 build 後的 Node 腳本（scripts/generate-sw.mjs）使用，
 * Node 會直接以 type stripping 執行它，所以：
 * - 不可 import 任何東西（尤其是 `@/` 別名，Node 解析不到）。
 * - 只能用「可直接抹掉」的 TS 語法（不用 enum、namespace、參數屬性）。
 */

/** 快取名稱前綴；activate 時只刪除自己這個前綴的舊快取，不誤刪其他東西。 */
export const CACHE_PREFIX = "pocket-ledger-";

/** build 產生在 out/ 根目錄的 SW 檔名。放根目錄 scope 才能涵蓋整個 App。 */
export const SERVICE_WORKER_FILE = "sw.js";

/** basePath（"" 或 "/pocket-ledger"）加上以 / 開頭的路徑。 */
export function joinBasePath(basePath: string, path: string): string {
  const base = basePath.replace(/\/+$/, "");
  const rest = path.startsWith("/") ? path : `/${path}`;
  return `${base}${rest}`;
}

/** SW 腳本網址與 scope。scope 結尾要有 /，否則 /pocket-ledger-x/ 這種路徑也會被涵蓋。 */
export function serviceWorkerPaths(basePath: string): { scriptUrl: string; scope: string } {
  return {
    scriptUrl: joinBasePath(basePath, `/${SERVICE_WORKER_FILE}`),
    scope: joinBasePath(basePath, "/"),
  };
}

/** out/ 底下哪些檔案要預先快取。 */
export function shouldPrecache(relativePath: string): boolean {
  const segments = relativePath.split("/");
  // .nojekyll 之類的隱藏檔不是給瀏覽器的
  if (segments.some((s) => s.startsWith("."))) return false;
  if (relativePath === SERVICE_WORKER_FILE) return false;
  if (relativePath.endsWith(".map")) return false;
  return true;
}

/**
 * out/ 內的相對檔案路徑轉成網址。
 * trailingSlash 開著，頁面是 xxx/index.html，瀏覽器實際請求的是 xxx/，快取鍵要用後者。
 */
export function filePathToUrl(relativePath: string, basePath: string): string {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (normalized === "index.html") return joinBasePath(basePath, "/");
  if (normalized.endsWith("/index.html")) {
    return joinBasePath(basePath, `/${normalized.slice(0, -"index.html".length)}`);
  }
  return joinBasePath(basePath, `/${normalized}`);
}

/** 由 out/ 的檔案清單產生預先快取網址（排序、去重，讓版本號只跟內容有關）。 */
export function buildPrecacheList(relativePaths: string[], basePath: string): string[] {
  const urls = relativePaths
    .map((p) => p.replace(/\\/g, "/"))
    .filter(shouldPrecache)
    .map((p) => filePathToUrl(p, basePath));
  return [...new Set(urls)].sort();
}

/**
 * 導覽請求的快取鍵：/reports 與 /reports/ 是同一頁；含副檔名的（404.html）維持原樣。
 * 這個函式會用 toString() 原樣注入 sw.js，所以內容只能是自足的 JS（不呼叫外部函式）。
 */
export function navigationCacheKey(pathname: string): string {
  if (pathname.endsWith("/")) return pathname;
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  if (last.includes(".")) return pathname;
  return `${pathname}/`;
}

export type ServiceWorkerConfig = {
  version: string;
  cachePrefix: string;
  scope: string;
  precache: string[];
};

/** 把設定與共用函式注入 SW 樣板（scripts/sw-template.js），產生 out/sw.js 的內容。 */
export function renderServiceWorker(template: string, config: ServiceWorkerConfig): string {
  return [
    "// 此檔由 scripts/generate-sw.mjs 在 build 後產生，請改 scripts/sw-template.js。",
    `const SW_CONFIG = ${JSON.stringify(config, null, 2)};`,
    `const navigationCacheKey = ${navigationCacheKey.toString()};`,
    template,
  ].join("\n");
}
