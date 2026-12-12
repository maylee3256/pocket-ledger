import { describe, expect, it } from "vitest";
import { LOCAL_STORAGE_KEYS } from "../enum/localStorageKeys";
import { readLastBackupAt, writeLastBackupAt } from "./backupHistory";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("backupHistory", () => {
  it("沒有紀錄回 null，寫入後讀得到", () => {
    const storage = memoryStorage();
    expect(readLastBackupAt(storage)).toBeNull();
    writeLastBackupAt(1765500000000, storage);
    expect(readLastBackupAt(storage)).toBe(1765500000000);
  });

  it("值壞掉視為沒有紀錄", () => {
    const key = LOCAL_STORAGE_KEYS.lastBackupAt;
    expect(readLastBackupAt(memoryStorage({ [key]: "abc" }))).toBeNull();
    expect(readLastBackupAt(memoryStorage({ [key]: "0" }))).toBeNull();
  });

  it("沒有 localStorage（伺服器輸出階段）回 null 且寫入不報錯", () => {
    expect(readLastBackupAt(null)).toBeNull();
    expect(() => writeLastBackupAt(1, null)).not.toThrow();
  });
});
