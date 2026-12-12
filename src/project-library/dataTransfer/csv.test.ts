import { describe, expect, it } from "vitest";
import { escapeCsvField, parseCsv, toCsv, UTF8_BOM } from "./csv";

describe("escapeCsvField", () => {
  it.each([
    ["午餐", "午餐"],
    ["a,b", '"a,b"'],
    ['說 "好"', '"說 ""好"""'],
    ["第一行\n第二行", '"第一行\n第二行"'],
    ["a\r\nb", '"a\r\nb"'],
    [" 前面空白", '" 前面空白"'],
    ["", ""],
  ])("%j → %j", (input, expected) => {
    expect(escapeCsvField(input)).toBe(expected);
  });
});

describe("toCsv / parseCsv", () => {
  const rows = [
    ["日期", "備註"],
    ["2026-01-01", '逗號, "引號"\r\n換行 🍜'],
    ["2026-01-02", ""],
    ["2026-01-03", "單純"],
  ];

  it("BOM 開頭、CRLF 換行、最後一列也有換行", () => {
    const csv = toCsv(rows);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    // 引號外的換行都是 CRLF
    expect(
      csv
        .slice(1)
        .split('"')
        .filter((_, i) => i % 2 === 0)
        .join(""),
    ).not.toMatch(/[^\r]\n/);
  });

  it("parseCsv 能還原 toCsv 的內容", () => {
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it("接受 LF 換行與沒有結尾換行", () => {
    expect(parseCsv('a,b\n"x\ny",z')).toEqual([
      ["a", "b"],
      ["x\ny", "z"],
    ]);
  });

  it("引號沒有關閉時丟錯", () => {
    expect(() => parseCsv('a,"b\n')).toThrow(/引號/);
  });
});
