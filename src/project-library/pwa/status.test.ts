import { describe, expect, it } from "vitest";
import {
  cacheVersionFrom,
  describeServiceWorker,
  formatBytes,
  formatUsage,
  serviceWorkerStateFrom,
} from "./status";

describe("formatBytes", () => {
  it.each([
    [0, "0 B"],
    [-1, "0 B"],
    [512, "512 B"],
    [1536, "1.5 KB"],
    [5 * 1024 * 1024, "5.0 MB"],
    [150 * 1024 * 1024, "150 MB"],
    [2 * 1024 ** 3, "2.0 GB"],
  ])("%d → %s", (bytes, expected) => expect(formatBytes(bytes)).toBe(expected));
});

describe("formatUsage", () => {
  it("顯示用量、配額與百分比", () => {
    expect(formatUsage(1024 ** 3, 4 * 1024 ** 3)).toBe("1.0 GB / 4.0 GB（25.0%）");
  });
  it("極小比例顯示 <0.1", () => {
    expect(formatUsage(1024, 1024 ** 3)).toBe("1.0 KB / 1.0 GB（<0.1%）");
  });
  it("不支援時回 null", () => {
    expect(formatUsage(null, null)).toBeNull();
  });
});

describe("serviceWorkerStateFrom", () => {
  it("沒有 registration", () => expect(serviceWorkerStateFrom(null)).toBe("unregistered"));
  it("更新中優先", () =>
    expect(serviceWorkerStateFrom({ installing: {}, waiting: null, active: {} })).toBe(
      "installing",
    ));
  it("啟用中", () =>
    expect(serviceWorkerStateFrom({ installing: null, waiting: null, active: {} })).toBe("active"));
});

describe("describeServiceWorker", () => {
  it("啟用但尚未接管頁面時提示重新開啟", () => {
    expect(describeServiceWorker("active", false)).toContain("重新開啟");
    expect(describeServiceWorker("active", true)).toContain("可離線");
  });
});

describe("cacheVersionFrom", () => {
  it("只認本 App 的前綴", () => {
    expect(cacheVersionFrom(["other-cache", "pocket-ledger-abc123"])).toBe("abc123");
    expect(cacheVersionFrom(["other-cache"])).toBeNull();
  });
});
