import { describe, expect, it } from "vitest";
import dayjs from "dayjs";
import {
  DAY_MS,
  FUTURE_TOLERANCE_MS,
  describeBackupReminder,
  evaluateBackupReminder,
  isSnoozeActive,
  snoozeUntilTomorrow,
} from "./backupReminder";

const now = new Date(2026, 11, 12, 21, 30).getTime();
const base = { now, thresholdDays: 7, hasTransactions: true };

describe("evaluateBackupReminder", () => {
  it("從未備份：有交易才提醒，剛安裝（沒有交易）不提醒", () => {
    expect(evaluateBackupReminder({ ...base, lastBackupAt: null })).toEqual({
      show: true,
      reason: "never",
    });
    expect(evaluateBackupReminder({ ...base, lastBackupAt: null, hasTransactions: false })).toEqual(
      { show: false },
    );
  });

  it("有備份紀錄時不看有沒有交易", () => {
    const r = evaluateBackupReminder({
      ...base,
      lastBackupAt: now - 8 * DAY_MS,
      hasTransactions: false,
    });
    expect(r).toEqual({ show: true, reason: "overdue", daysSince: 8 });
  });

  it("門檻內不提醒", () => {
    expect(evaluateBackupReminder({ ...base, lastBackupAt: now })).toEqual({ show: false });
    expect(evaluateBackupReminder({ ...base, lastBackupAt: now - 3 * DAY_MS })).toEqual({
      show: false,
    });
  });

  it("剛好等於門檻不提醒，超過 1 毫秒就提醒", () => {
    expect(evaluateBackupReminder({ ...base, lastBackupAt: now - 7 * DAY_MS })).toEqual({
      show: false,
    });
    expect(evaluateBackupReminder({ ...base, lastBackupAt: now - 7 * DAY_MS - 1 })).toEqual({
      show: true,
      reason: "overdue",
      daysSince: 7,
    });
  });

  it("天數無條件捨去", () => {
    const r = evaluateBackupReminder({ ...base, lastBackupAt: now - 30.9 * DAY_MS });
    expect(r).toEqual({ show: true, reason: "overdue", daysSince: 30 });
  });

  it("門檻天數改變時跟著變", () => {
    const lastBackupAt = now - 2 * DAY_MS;
    expect(evaluateBackupReminder({ ...base, lastBackupAt, thresholdDays: 1 }).show).toBe(true);
    expect(evaluateBackupReminder({ ...base, lastBackupAt, thresholdDays: 3 }).show).toBe(false);
  });

  it("備份時間在未來（時鐘被往回調）要提醒，容許小幅誤差", () => {
    expect(
      evaluateBackupReminder({ ...base, lastBackupAt: now + FUTURE_TOLERANCE_MS + 1 }),
    ).toEqual({ show: true, reason: "clockSkew" });
    expect(evaluateBackupReminder({ ...base, lastBackupAt: now + 30 * DAY_MS })).toEqual({
      show: true,
      reason: "clockSkew",
    });
    expect(evaluateBackupReminder({ ...base, lastBackupAt: now + FUTURE_TOLERANCE_MS })).toEqual({
      show: false,
    });
  });

  it("備份後（lastBackupAt 更新為現在）提醒消失", () => {
    const before = evaluateBackupReminder({ ...base, lastBackupAt: null });
    expect(before.show).toBe(true);
    expect(evaluateBackupReminder({ ...base, lastBackupAt: now })).toEqual({ show: false });
  });
});

describe("稍後提醒", () => {
  it("隱藏到隔天 00:00", () => {
    const until = snoozeUntilTomorrow(now);
    expect(dayjs(until).format("YYYY-MM-DD HH:mm")).toBe("2026-12-13 00:00");
    expect(isSnoozeActive(until, now)).toBe(true);
    expect(isSnoozeActive(until, until - 1)).toBe(true);
    expect(isSnoozeActive(until, until)).toBe(false);
  });

  it("剛過午夜按下也只隱藏到下一個午夜", () => {
    const justAfterMidnight = new Date(2026, 11, 12, 0, 0, 1).getTime();
    const until = snoozeUntilTomorrow(justAfterMidnight);
    expect(dayjs(until).format("YYYY-MM-DD HH:mm")).toBe("2026-12-13 00:00");
    expect(isSnoozeActive(until, justAfterMidnight)).toBe(true);
  });

  it("沒有紀錄或超過一天以上的值（時鐘往回調、值被改）視為無效，不能永久關閉", () => {
    expect(isSnoozeActive(null, now)).toBe(false);
    expect(isSnoozeActive(now + 3 * DAY_MS, now)).toBe(false);
    expect(isSnoozeActive(Number.MAX_SAFE_INTEGER, now)).toBe(false);
  });
});

describe("describeBackupReminder", () => {
  it("各種原因的標題", () => {
    expect(describeBackupReminder({ show: true, reason: "never" })).toBe("還沒有備份過帳本");
    expect(describeBackupReminder({ show: true, reason: "overdue", daysSince: 9 })).toBe(
      "已經 9 天沒有備份",
    );
    expect(describeBackupReminder({ show: true, reason: "clockSkew" })).toContain("重新備份");
  });
});
