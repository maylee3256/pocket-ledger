import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildPrecacheList,
  filePathToUrl,
  joinBasePath,
  navigationCacheKey,
  renderServiceWorker,
  serviceWorkerPaths,
  shouldPrecache,
} from "./precache";

describe("joinBasePath", () => {
  it("沒有 basePath 時原樣回傳", () => {
    expect(joinBasePath("", "/sw.js")).toBe("/sw.js");
  });
  it("有 basePath 時加上前綴", () => {
    expect(joinBasePath("/pocket-ledger", "/sw.js")).toBe("/pocket-ledger/sw.js");
  });
  it("容錯：basePath 結尾多 /、path 少 /", () => {
    expect(joinBasePath("/pocket-ledger/", "sw.js")).toBe("/pocket-ledger/sw.js");
  });
});

describe("serviceWorkerPaths", () => {
  it("根目錄部署", () => {
    expect(serviceWorkerPaths("")).toEqual({ scriptUrl: "/sw.js", scope: "/" });
  });
  it("GitHub Pages 子路徑：scope 結尾要有 /", () => {
    expect(serviceWorkerPaths("/pocket-ledger")).toEqual({
      scriptUrl: "/pocket-ledger/sw.js",
      scope: "/pocket-ledger/",
    });
  });
});

describe("shouldPrecache", () => {
  it.each(["index.html", "reports/index.html", "_next/static/chunks/a.js", "manifest.webmanifest"])(
    "收錄 %s",
    (p) => expect(shouldPrecache(p)).toBe(true),
  );
  it.each([".nojekyll", "sw.js", "_next/static/chunks/a.js.map", "a/.DS_Store"])("排除 %s", (p) =>
    expect(shouldPrecache(p)).toBe(false),
  );
});

describe("filePathToUrl", () => {
  it("首頁 index.html → 目錄網址", () => {
    expect(filePathToUrl("index.html", "")).toBe("/");
    expect(filePathToUrl("index.html", "/pocket-ledger")).toBe("/pocket-ledger/");
  });
  it("分頁 index.html → 有結尾 / 的目錄網址", () => {
    expect(filePathToUrl("reports/index.html", "/pocket-ledger")).toBe("/pocket-ledger/reports/");
  });
  it("一般檔案保留檔名", () => {
    expect(filePathToUrl("reports/index.txt", "")).toBe("/reports/index.txt");
    expect(filePathToUrl("404.html", "/pocket-ledger")).toBe("/pocket-ledger/404.html");
  });
  it("Windows 路徑分隔符", () => {
    expect(filePathToUrl("settings\\index.html", "")).toBe("/settings/");
  });
});

describe("buildPrecacheList", () => {
  const files = [
    "settings/index.html",
    "index.html",
    "sw.js",
    ".nojekyll",
    "_next/static/chunks/app.js",
    "reports/index.html",
    "accounts/index.html",
    "icon/icon-192.png",
  ];

  it("包含四個分頁、排除 sw.js 與隱藏檔，並排序", () => {
    expect(buildPrecacheList(files, "/pocket-ledger")).toEqual([
      "/pocket-ledger/",
      "/pocket-ledger/_next/static/chunks/app.js",
      "/pocket-ledger/accounts/",
      "/pocket-ledger/icon/icon-192.png",
      "/pocket-ledger/reports/",
      "/pocket-ledger/settings/",
    ]);
  });

  it("檔案順序不同結果相同（版本號才穩定）", () => {
    expect(buildPrecacheList([...files].reverse(), "")).toEqual(buildPrecacheList(files, ""));
  });
});

describe("navigationCacheKey", () => {
  it.each([
    ["/", "/"],
    ["/pocket-ledger", "/pocket-ledger/"],
    ["/pocket-ledger/reports", "/pocket-ledger/reports/"],
    ["/pocket-ledger/reports/", "/pocket-ledger/reports/"],
    ["/pocket-ledger/404.html", "/pocket-ledger/404.html"],
  ])("%s → %s", (input, expected) => expect(navigationCacheKey(input)).toBe(expected));
});

describe("renderServiceWorker", () => {
  const template = readFileSync(
    new URL("../../../scripts/sw-template.js", import.meta.url),
    "utf8",
  );
  const source = renderServiceWorker(template, {
    version: "abc123",
    cachePrefix: "pocket-ledger-",
    scope: "/pocket-ledger/",
    precache: ["/pocket-ledger/", "/pocket-ledger/reports/"],
  });

  it("注入設定", () => {
    expect(source).toContain('"version": "abc123"');
    expect(source).toContain('"/pocket-ledger/reports/"');
  });

  it("產生的 sw.js 可在模擬的 SW 環境執行並註冊事件", () => {
    const listeners: string[] = [];
    const fakeSelf = { addEventListener: (type: string) => listeners.push(type) };
    // 語法錯誤（例如注入的函式殘留型別）會在這裡丟出
    new Function("self", source)(fakeSelf);
    expect(listeners.sort()).toEqual(["activate", "fetch", "install"]);
  });

  it("注入的 navigationCacheKey 與原函式行為一致", () => {
    const fn = new Function("self", `${source}\nreturn navigationCacheKey;`)({
      addEventListener() {},
    }) as (p: string) => string;
    expect(fn("/pocket-ledger/reports")).toBe("/pocket-ledger/reports/");
  });
});
