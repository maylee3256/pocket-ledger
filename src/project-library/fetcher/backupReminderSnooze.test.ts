import { describe, expect, it } from "vitest";
import { LOCAL_STORAGE_KEYS } from "../enum/localStorageKeys";
import { readBackupReminderSnooze, writeBackupReminderSnooze } from "./backupReminderSnooze";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("backupReminderSnooze", () => {
  it("沒有紀錄回 null，寫入後讀得到", () => {
    const storage = memoryStorage();
    expect(readBackupReminderSnooze(storage)).toBeNull();
    writeBackupReminderSnooze(1765500000000, storage);
    expect(readBackupReminderSnooze(storage)).toBe(1765500000000);
  });

  it("值壞掉視為沒有紀錄；沒有 localStorage 時不報錯", () => {
    const key = LOCAL_STORAGE_KEYS.backupReminderSnoozeUntil;
    expect(readBackupReminderSnooze(memoryStorage({ [key]: "abc" }))).toBeNull();
    expect(readBackupReminderSnooze(null)).toBeNull();
    expect(() => writeBackupReminderSnooze(1, null)).not.toThrow();
  });
});
