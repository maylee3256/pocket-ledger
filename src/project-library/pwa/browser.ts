import { appConfig } from "@/project-library/config/appConfig";
import { CACHE_PREFIX, serviceWorkerPaths } from "./precache";
import { cacheVersionFrom, serviceWorkerStateFrom, type PwaStatus } from "./status";

/** 只在瀏覽器呼叫。sw.js 由 build 後腳本產生，dev 沒有這個檔，也不該快取開發中的檔案。 */
const isProduction = process.env.NODE_ENV === "production";

function hasServiceWorker() {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator;
}

/**
 * 註冊 Service Worker。dev 模式改為移除既有註冊與快取：
 * npm start 與 npm run dev 都用 localhost:3000，舊的 SW 會讓開發畫面停在快取版本。
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!hasServiceWorker()) return null;
  const { scriptUrl, scope } = serviceWorkerPaths(appConfig.basePath);

  if (!isProduction) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((r) => r.unregister()));
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith(CACHE_PREFIX)).map((k) => caches.delete(k)),
      );
    }
    return null;
  }

  // updateViaCache: "none"：檢查 sw.js 更新時略過 HTTP 快取（GitHub Pages 預設快取 10 分鐘）
  const registration = await navigator.serviceWorker.register(scriptUrl, {
    scope,
    updateViaCache: "none",
  });
  // 主畫面 App 常常只是切回前景而沒有重新導覽，這時也檢查一次新版
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") registration.update().catch(() => {});
  });
  return registration;
}

/** 要求持久儲存，降低 iOS 清除網站資料的機會。回傳是否已持久化；不支援回 null。 */
export async function requestPersistentStorage(): Promise<boolean | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return null;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

export function isStandalone(): boolean {
  // iOS Safari 舊版只提供 navigator.standalone
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia("(display-mode: standalone)").matches;
}

export async function readPwaStatus(): Promise<PwaStatus> {
  const storage = navigator.storage;
  const [persisted, estimate] = await Promise.all([
    storage?.persisted ? storage.persisted() : Promise.resolve(null),
    storage?.estimate ? storage.estimate() : Promise.resolve(null),
  ]);

  let serviceWorker: PwaStatus["serviceWorker"] = "unsupported";
  let controlled = false;
  if (hasServiceWorker()) {
    controlled = navigator.serviceWorker.controller != null;
    if (!isProduction) {
      serviceWorker = "disabled-dev";
    } else {
      const { scope } = serviceWorkerPaths(appConfig.basePath);
      const registration = await navigator.serviceWorker.getRegistration(scope);
      serviceWorker = serviceWorkerStateFrom(registration ?? null);
    }
  }

  const cacheVersion = "caches" in window ? cacheVersionFrom(await caches.keys()) : null;

  return {
    standalone: isStandalone(),
    persisted,
    usage: estimate?.usage ?? null,
    quota: estimate?.quota ?? null,
    serviceWorker,
    controlled,
    cacheVersion,
  };
}
