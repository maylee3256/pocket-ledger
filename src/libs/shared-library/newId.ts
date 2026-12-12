/**
 * 新資料的 id。crypto.randomUUID 只在安全來源（https、localhost）可用；用 http 區網連到開發機測試 iPhone
 * 時沒有，退回 getRandomValues（不限安全來源）。CategoryFormDialog、ProjectFormDialog 各有一份同樣的寫法，
 * X03 起的新程式改用這支。
 */
export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
