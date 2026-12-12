import { iconNames } from "lucide-react/dynamic";
import { describe, expect, it } from "vitest";
import {
  buildDefaultAccounts,
  buildDefaultCategories,
  DEFAULT_CASH_ACCOUNT_ID,
  DEFAULT_FEE_CATEGORY_ID,
  DEFAULT_ID_PREFIX,
  shouldCreateDefaultData,
} from "./defaultLedgerData";
import { defaultFeeCategoryId } from "./transactions";

const categories = buildDefaultCategories();

describe("buildDefaultCategories", () => {
  it("id 不重複且都是固定的 default- 前綴", () => {
    const ids = categories.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach((id) => expect(id.startsWith(`${DEFAULT_ID_PREFIX}cat-`)).toBe(true));
    // 每次產生的結果相同，重複寫入才會覆寫同一批
    expect(buildDefaultCategories()).toEqual(categories);
  });

  it("兩層結構：子分類指向同種類、排在前面的主分類；主分類不再有上層", () => {
    const seen = new Map<string, (typeof categories)[number]>();
    for (const c of categories) {
      if (c.parentId) {
        const parent = seen.get(c.parentId);
        expect(parent, `${c.name} 的主分類要先出現`).toBeDefined();
        expect(parent?.parentId).toBeUndefined();
        expect(parent?.kind).toBe(c.kind);
      }
      seen.set(c.id, c);
    }
  });

  it("支出與收入都有主分類，且每個主分類至少一個子分類", () => {
    for (const kind of ["expense", "income"] as const) {
      const parents = categories.filter((c) => c.kind === kind && !c.parentId);
      expect(parents.length).toBeGreaterThan(0);
      parents.forEach((p) => {
        expect(categories.some((c) => c.parentId === p.id)).toBe(true);
      });
    }
  });

  it("同一層的名稱不重複、全部未封存", () => {
    const keys = categories.map((c) => `${c.kind}/${c.parentId ?? ""}/${c.name}`);
    expect(new Set(keys).size).toBe(keys.length);
    categories.forEach((c) => expect(c.archived).toBe(false));
  });

  it("icon 都是 lucide-react 存在的 kebab-case 圖示名稱", () => {
    for (const c of categories) {
      // iconNames 是 lucide-react 官方的 kebab-case 名稱清單，DynamicIcon 也吃這個名稱
      expect(iconNames, c.name).toContain(c.icon);
    }
  });
});

describe("T03 手續費預設分類", () => {
  it("預設分類有「手續費」支出分類，defaultFeeCategoryId 找得到", () => {
    const fee = categories.find((c) => c.id === DEFAULT_FEE_CATEGORY_ID);
    expect(fee).toMatchObject({ name: "手續費", kind: "expense", archived: false });
    expect(defaultFeeCategoryId(categories)).toBe(DEFAULT_FEE_CATEGORY_ID);
  });
});

describe("buildDefaultAccounts", () => {
  it("只有一個「現金」帳戶，幣別用傳入的預設幣別、初始餘額 0", () => {
    expect(buildDefaultAccounts("TWD")).toEqual([
      {
        id: DEFAULT_CASH_ACCOUNT_ID,
        name: "現金",
        type: "cash",
        currency: "TWD",
        initialBalance: 0,
        archived: false,
        sortOrder: 0,
      },
    ]);
    expect(buildDefaultAccounts("JPY")[0].currency).toBe("JPY");
  });
});

describe("shouldCreateDefaultData", () => {
  it("帳戶與分類都空才建立", () => {
    expect(shouldCreateDefaultData({ accounts: [], categories: [] })).toBe(true);
    expect(shouldCreateDefaultData({ accounts: [{}], categories: [] })).toBe(false);
    expect(shouldCreateDefaultData({ accounts: [], categories: [{}] })).toBe(false);
  });
});
