import { describe, expect, it } from "vitest";
import type { Tag, Transaction } from "../interface/ledger";
import {
  countTagTransactions,
  findTagByName,
  nextTagSortOrder,
  normalizeTagIds,
  normalizeTagName,
  removeTagId,
  resolveTagNames,
  TAG_NAME_MAX_LENGTH,
  tagsOf,
  validateTagName,
  withTagIds,
} from "./tags";

const tags: Tag[] = [
  { id: "a", name: "報帳", sortOrder: 0 },
  { id: "b", name: "Trip", sortOrder: 3 },
];

describe("標籤名稱", () => {
  it("去掉前後空白與開頭的 #，中間連續空白併成一個", () => {
    expect(normalizeTagName("  #旅行  ")).toBe("旅行");
    expect(normalizeTagName("＃＃東京  自由行")).toBe("東京 自由行");
  });

  it("空白、太長、不分大小寫重複都不合法；改名時跟自己同名可以", () => {
    expect(validateTagName(" # ", tags)).toMatch(/請輸入/);
    expect(validateTagName("字".repeat(TAG_NAME_MAX_LENGTH + 1), tags)).toMatch(/最多/);
    expect(validateTagName("#trip", tags)).toMatch(/已經有「trip」/);
    expect(validateTagName("TRIP", tags, "b")).toBeNull();
    expect(validateTagName("a;b", tags)).toMatch(/分號/);
    expect(validateTagName("生日", tags)).toBeNull();
  });

  it("依名稱找標籤不分大小寫", () => {
    expect(findTagByName(tags, "#TRIP")?.id).toBe("b");
    expect(findTagByName(tags, "")).toBeUndefined();
  });

  it("新標籤排在最後", () => {
    expect(nextTagSortOrder(tags)).toBe(4);
    expect(nextTagSortOrder([])).toBe(0);
  });
});

describe("交易上的 tagIds", () => {
  const tx = { id: "t", tagIds: ["a", "b"] } as Transaction;

  it("去重、空的不存", () => {
    expect(normalizeTagIds(["a", "b", "a", ""])).toEqual(["a", "b"]);
    expect(normalizeTagIds([])).toBeUndefined();
    expect(withTagIds(tx, [])).not.toHaveProperty("tagIds");
    expect(withTagIds<{ id: string; tagIds?: string[] }>({ id: "x" }, ["a"])).toEqual({
      id: "x",
      tagIds: ["a"],
    });
  });

  it("拿掉標籤；沒貼的回 null；拿掉最後一個時整欄刪除；不改動輸入", () => {
    expect(removeTagId(tx, "a")?.tagIds).toEqual(["b"]);
    expect(removeTagId(tx, "z")).toBeNull();
    expect(removeTagId({ id: "y", tagIds: ["a"] }, "a")).toEqual({ id: "y" });
    expect(tx.tagIds).toEqual(["a", "b"]);
  });

  it("依順序取標籤，已刪除的略過；計算貼了標籤的筆數", () => {
    const byId = new Map(tags.map((t) => [t.id, t]));
    expect(tagsOf(["b", "gone", "a"], byId).map((t) => t.name)).toEqual(["Trip", "報帳"]);
    expect(
      countTagTransactions("a", [tx, { ...tx, tagIds: ["b"] }, { ...tx, tagIds: undefined }]),
    ).toBe(1);
  });
});

describe("resolveTagNames（D04 匯入）", () => {
  it("已有的沿用、沒有的建立，同名只建一次，不改動 existing", () => {
    let n = 0;
    const existing = [...tags];
    const result = resolveTagNames(["#trip", "#生日", "生日", " "], existing, () => `new${++n}`);
    expect(result.ids).toEqual(["b", "new1"]);
    expect(result.created).toEqual([{ id: "new1", name: "生日", sortOrder: 4 }]);
    expect(existing).toEqual(tags);
  });
});
