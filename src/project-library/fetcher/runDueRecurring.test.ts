import { describe, expect, it } from "vitest";
import { createMemorySource } from "./memorySource";
import { runDueRecurring } from "./runDueRecurring";

describe("runDueRecurring", () => {
  it("同時呼叫兩次共用同一次執行；結束後可以再跑", async () => {
    const source = createMemorySource();
    await source.saveRecurringRule({
      id: "rent",
      frequency: "monthly",
      interval: 1,
      nextDate: "2026-01-31",
      template: { type: "expense", amount: 100, accountId: "cash" },
    });
    const options = { today: "2026-02-28", primaryCurrency: "TWD" };
    const first = runDueRecurring(source, options);
    expect(runDueRecurring(source, options)).toBe(first);
    expect((await first).created).toBe(2);
    expect((await runDueRecurring(source, { ...options, today: "2026-03-31" })).created).toBe(1);
  });
});
