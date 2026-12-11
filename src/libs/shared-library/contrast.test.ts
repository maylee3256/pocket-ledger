import { describe, expect, it } from "vitest";
import { contrastRatio, parseHex, relativeLuminance } from "./contrast";

describe("parseHex", () => {
  it("支援 3 碼與 6 碼、大小寫", () => {
    expect(parseHex("#fff")).toEqual([255, 255, 255]);
    expect(parseHex("#0F766E")).toEqual([15, 118, 110]);
  });
  it("格式錯誤丟錯", () => {
    expect(() => parseHex("0f766e")).toThrow();
    expect(() => parseHex("#12345")).toThrow();
    expect(() => parseHex("oklch(1 0 0)")).toThrow();
  });
});

describe("relativeLuminance", () => {
  it("黑白端點", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 10);
  });
  it("低亮度走線性段", () => {
    // 10/255 = 0.0392 < 0.04045，應為 c / 12.92
    expect(relativeLuminance("#0a0a0a")).toBeCloseTo(10 / 255 / 12.92, 10);
  });
});

describe("contrastRatio", () => {
  it("黑白為 21:1、同色為 1:1", () => {
    expect(contrastRatio("#000", "#fff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBe(1);
  });
  it("與順序無關", () => {
    expect(contrastRatio("#0f766e", "#ffffff")).toBe(contrastRatio("#ffffff", "#0f766e"));
  });
  it("對照已知數值", () => {
    // WebAIM Contrast Checker：#767676 對白 = 4.54:1（AA 最淺的灰）
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    // #0f766e 對白 = 5.47:1
    expect(contrastRatio("#0f766e", "#ffffff")).toBeCloseTo(5.47, 2);
  });
});
