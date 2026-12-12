import type { Account, Category, CategoryKind, CurrencyCode } from "../interface/ledger";

/**
 * 第一次開啟 App 時建立的預設資料（F04）：兩層的支出／收入分類與一個「現金」帳戶。
 *
 * id 全部寫死（default-…）：React StrictMode 重複執行、或兩個分頁同時第一次開啟時，
 * 寫入的都是同一批 id，只會覆寫成一樣的內容，不會多出第二份。
 * icon 存 lucide-react 的圖示名稱（kebab-case），分類管理頁（C01）依此顯示。
 */

export const DEFAULT_CASH_ACCOUNT_ID = "default-account-cash";

/** 預設資料的 id 前綴；之後若要辨認「這筆是預設建立的」可用 */
export const DEFAULT_ID_PREFIX = "default-";

/** T03 轉帳手續費的預設分類（「其他支出 › 手續費」） */
export const DEFAULT_FEE_CATEGORY_ID = `${DEFAULT_ID_PREFIX}cat-other-expense-fees`;

interface CategorySeed {
  /** id 後綴，完整 id 為 default-cat-<key> */
  key: string;
  name: string;
  icon: string;
  children?: Omit<CategorySeed, "children">[];
}

const EXPENSE_SEEDS: CategorySeed[] = [
  {
    key: "food",
    name: "餐飲",
    icon: "utensils",
    children: [
      { key: "food-breakfast", name: "早餐", icon: "coffee" },
      { key: "food-lunch", name: "午餐", icon: "sandwich" },
      { key: "food-dinner", name: "晚餐", icon: "soup" },
      { key: "food-drinks", name: "飲料", icon: "cup-soda" },
      { key: "food-snacks", name: "點心零食", icon: "cookie" },
    ],
  },
  {
    key: "transport",
    name: "交通",
    icon: "bus",
    children: [
      { key: "transport-public", name: "大眾運輸", icon: "train-front" },
      { key: "transport-taxi", name: "計程車", icon: "car-taxi-front" },
      { key: "transport-fuel", name: "加油", icon: "fuel" },
      { key: "transport-parking", name: "停車費", icon: "car" },
    ],
  },
  {
    key: "shopping",
    name: "購物",
    icon: "shopping-bag",
    children: [
      { key: "shopping-daily", name: "日用品", icon: "sparkles" },
      { key: "shopping-clothes", name: "服飾", icon: "shirt" },
      { key: "shopping-electronics", name: "3C 產品", icon: "smartphone" },
    ],
  },
  {
    key: "housing",
    name: "居家",
    icon: "house",
    children: [
      { key: "housing-rent", name: "房租", icon: "building-2" },
      { key: "housing-utilities", name: "水電瓦斯", icon: "lightbulb" },
      { key: "housing-telecom", name: "網路電信", icon: "wifi" },
    ],
  },
  {
    key: "entertainment",
    name: "娛樂",
    icon: "gamepad-2",
    children: [
      { key: "entertainment-movies", name: "電影", icon: "clapperboard" },
      { key: "entertainment-travel", name: "旅遊", icon: "plane" },
      { key: "entertainment-sports", name: "運動健身", icon: "dumbbell" },
    ],
  },
  {
    key: "medical",
    name: "醫療",
    icon: "heart-pulse",
    children: [
      { key: "medical-clinic", name: "看診", icon: "stethoscope" },
      { key: "medical-medicine", name: "藥品", icon: "pill" },
    ],
  },
  {
    key: "education",
    name: "學習",
    icon: "graduation-cap",
    children: [
      { key: "education-books", name: "書籍", icon: "book-open" },
      { key: "education-courses", name: "課程", icon: "book" },
    ],
  },
  {
    key: "other-expense",
    name: "其他支出",
    icon: "ellipsis",
    children: [
      { key: "other-expense-gifts", name: "禮物紅包", icon: "gift" },
      { key: "other-expense-misc", name: "雜項", icon: "shapes" },
      // T03 轉帳手續費預設記在這裡；只有新資料庫會建立，舊使用者由 defaultFeeCategoryId 依名稱找
      { key: "other-expense-fees", name: "手續費", icon: "receipt-text" },
    ],
  },
];

const INCOME_SEEDS: CategorySeed[] = [
  {
    key: "salary",
    name: "薪資",
    icon: "briefcase",
    children: [
      { key: "salary-pay", name: "薪水", icon: "banknote" },
      { key: "salary-bonus", name: "獎金", icon: "award" },
    ],
  },
  {
    key: "investment",
    name: "投資",
    icon: "trending-up",
    children: [
      { key: "investment-interest", name: "利息", icon: "piggy-bank" },
      { key: "investment-dividends", name: "股利", icon: "coins" },
    ],
  },
  {
    key: "other-income",
    name: "其他收入",
    icon: "hand-coins",
    children: [
      { key: "other-income-refund", name: "退款", icon: "undo-2" },
      { key: "other-income-gifts", name: "收到紅包", icon: "gift" },
    ],
  },
];

const categoryId = (key: string) => `${DEFAULT_ID_PREFIX}cat-${key}`;

function expandSeeds(seeds: CategorySeed[], kind: CategoryKind): Category[] {
  return seeds.flatMap((seed, index) => {
    const parent: Category = {
      id: categoryId(seed.key),
      name: seed.name,
      kind,
      icon: seed.icon,
      archived: false,
      sortOrder: index,
    };
    const children = (seed.children ?? []).map<Category>((child, childIndex) => ({
      id: categoryId(child.key),
      name: child.name,
      kind,
      parentId: parent.id,
      icon: child.icon,
      archived: false,
      sortOrder: childIndex,
    }));
    return [parent, ...children];
  });
}

/** 預設分類；主分類一定排在自己的子分類前面，依序寫入時 parentId 指向的主分類已存在 */
export function buildDefaultCategories(): Category[] {
  return [...expandSeeds(EXPENSE_SEEDS, "expense"), ...expandSeeds(INCOME_SEEDS, "income")];
}

export function buildDefaultAccounts(currency: CurrencyCode): Account[] {
  return [
    {
      id: DEFAULT_CASH_ACCOUNT_ID,
      name: "現金",
      type: "cash",
      currency,
      initialBalance: 0,
      archived: false,
      sortOrder: 0,
    },
  ];
}

/**
 * 只有帳戶與分類都是空的（全新或清空過的資料庫）才建立。
 * 只要有任何一筆（包含已封存、改過名的預設資料），就當作使用者已經在用，不補、不覆蓋。
 */
export function shouldCreateDefaultData(existing: {
  accounts: readonly unknown[];
  categories: readonly unknown[];
}): boolean {
  return existing.accounts.length === 0 && existing.categories.length === 0;
}
