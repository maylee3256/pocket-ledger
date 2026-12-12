import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 防回歸（S03）：畫面上的金額必須經過 components/Money 或 useAmountFormatter()，
 * 隱藏金額才會一次生效。這裡掃 src/app 與 src/components 的原始碼，
 * 直接格式化金額的呼叫一律擋下。之後新增的頁面若違反就會失敗。
 *
 * 真的需要例外（例如之後在 components/ 做匯出 UI 要輸出原始金額）時，
 * 把檔案加進 ALLOWLIST 並寫明理由。
 */
const SRC = join(__dirname, "..", "..");
const SCAN_DIRS = ["app", "components"];

const ALLOWLIST: Record<string, string> = {
  "components/Money/Money.tsx": "金額元件本身",
};

const FORBIDDEN: { pattern: RegExp; hint: string }[] = [
  { pattern: /\bformatAmount\b/, hint: "畫面用 <Money>，純文字用 useAmountFormatter()" },
  { pattern: /\bformatMinorAmount\b/, hint: "CSV 專用，畫面用 <Money>" },
  { pattern: /\bmaskAmount\b/, hint: "用 <Money> 或 useAmountFormatter()，不要自己判斷隱藏" },
  { pattern: /\bIntl\.NumberFormat\b/, hint: "金額格式化集中在 dataTransfer/money.ts" },
  { pattern: /\.toLocaleString\(/, hint: "金額請用 <Money>；非金額數字請改用其他寫法" },
];

function listSources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listSources(full);
    if (!/\.(ts|tsx)$/.test(name) || /\.test\.tsx?$/.test(name)) return [];
    return [full];
  });
}

describe("金額顯示一律經過 Money／useAmountFormatter（S03 防回歸）", () => {
  const files = SCAN_DIRS.flatMap((d) => listSources(join(SRC, d)));

  it("有掃到檔案", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("src/app、src/components 不直接格式化金額", () => {
    const violations: string[] = [];
    for (const file of files) {
      const rel = relative(SRC, file).split(sep).join("/");
      if (rel in ALLOWLIST) continue;
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          for (const { pattern, hint } of FORBIDDEN) {
            if (pattern.test(line)) violations.push(`${rel}:${i + 1} ${pattern}（${hint}）`);
          }
        });
    }
    expect(violations).toEqual([]);
  });
});
