import { describe, expect, it } from "vitest";
import {
  dismissBudgetAlerts,
  parseDismissedBudgetAlerts,
  readDismissedBudgetAlertsRaw,
} from "./budgetAlertDismissal";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

describe("budgetAlertDismissal", () => {
  it("記住按過的 key，重複的不加；最多保留 50 個（留最新的）", () => {
    const storage = memoryStorage();
    dismissBudgetAlerts(["a", "b"], storage);
    dismissBudgetAlerts(["b", "c"], storage);
    expect(parseDismissedBudgetAlerts(readDismissedBudgetAlertsRaw(storage))).toEqual([
      "a",
      "b",
      "c",
    ]);
    dismissBudgetAlerts(
      Array.from({ length: 60 }, (_, i) => `k${i}`),
      storage,
    );
    const keys = parseDismissedBudgetAlerts(readDismissedBudgetAlertsRaw(storage));
    expect(keys).toHaveLength(50);
    expect(keys.at(-1)).toBe("k59");
  });

  it("壞掉的值當成沒有", () => {
    expect(parseDismissedBudgetAlerts("{")).toEqual([]);
    expect(parseDismissedBudgetAlerts('{"a":1}')).toEqual([]);
    expect(parseDismissedBudgetAlerts(null)).toEqual([]);
  });
});
