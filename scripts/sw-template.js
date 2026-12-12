/* global SW_CONFIG, navigationCacheKey */
// Service Worker 樣板。build 後 scripts/generate-sw.mjs 會在開頭注入：
// - SW_CONFIG：版本號、快取前綴、scope（含 basePath）、預先快取網址清單
// - navigationCacheKey：src/project-library/pwa/precache.ts 的同名函式
// 快取策略：
// - 安裝時預先快取整個靜態輸出，加入主畫面後飛航模式也能開每個分頁。
// - 導覽（HTML）network-first：有網路就拿新版，離線或逾時退回快取。
// - 其他靜態檔 cache-first：_next/static 檔名含雜湊，內容不會變。
// - 新版部署 → sw.js 內容（版本號）改變 → 安裝新快取、刪除舊版本快取。

const CACHE_NAME = `${SW_CONFIG.cachePrefix}${SW_CONFIG.version}`;
const SCOPE = SW_CONFIG.scope;
const NOT_FOUND_URL = `${SCOPE}404.html`;
// 網路很慢（訊號差）時，等太久就先給快取版本
const NAVIGATION_TIMEOUT_MS = 3000;
const MATCH_OPTIONS = { ignoreSearch: true, ignoreVary: true };

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        SW_CONFIG.precache.map(async (url) => {
          // cache: "reload" 略過 HTTP 快取，避免把上一版的檔案收進新版本快取
          const response = await fetch(new Request(url, { cache: "reload" }));
          if (!response.ok) throw new Error(`預先快取失敗：${url}（${response.status}）`);
          await cache.put(url, await withoutRedirect(response));
        }),
      );
      // 靜態檔都在新快取裡了，直接接手，不必等所有分頁關閉
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(SW_CONFIG.cachePrefix) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request, url));
  } else {
    event.respondWith(handleAsset(request));
  }
});

async function handleNavigation(request, url) {
  const cache = await caches.open(CACHE_NAME);
  const key = navigationCacheKey(url.pathname);
  const network = fetch(request).then((response) => {
    // 只存正常的 200；轉址（opaqueredirect）與錯誤頁不存
    if (response.ok && response.type === "basic") {
      withoutRedirect(response.clone()).then((clean) => cache.put(key, clean));
    }
    return response;
  });
  // 逾時後 network 仍可能失敗，先接住避免 unhandled rejection
  network.catch(() => {});

  try {
    return await withTimeout(network, NAVIGATION_TIMEOUT_MS);
  } catch {
    const cached = await cache.match(key, MATCH_OPTIONS);
    if (cached) return cached;
    try {
      return await network;
    } catch {
      return (await cache.match(NOT_FOUND_URL)) ?? Response.error();
    }
  }
}

async function handleAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  // RSC 資料請求帶 ?_rsc=…，用 ignoreSearch 對到預先快取的 .txt
  const cached = await cache.match(request, MATCH_OPTIONS);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    cache.put(request, response.clone());
  }
  return response;
}

// 經過轉址的 Response 不能拿來回應導覽請求（Safari、Chrome 都會報錯），
// 例如 npm start 的 serve 會把 /reports/ 轉到 /reports。重新包一份就沒有轉址標記。
async function withoutRedirect(response) {
  if (!response.redirected) return response;
  return new Response(await response.blob(), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
