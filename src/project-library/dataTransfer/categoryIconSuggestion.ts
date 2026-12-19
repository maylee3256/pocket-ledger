import type { Category } from "@/project-library/interface/ledger";

/**
 * 依分類名稱猜圖示：MOZE 匯入建立的分類沒有圖示，分類管理頁可一鍵補上。
 * 由上往下比對，先中先用，所以較具體的關鍵字（「機車稅」的稅、「房貸」）要排在較廣的（機車、房）前面。
 * 圖示名稱都必須在 components/Category/categoryIcons.ts 的 CATEGORY_ICONS 裡（測試會檢查）。
 */
const RULES: readonly (readonly [keywords: readonly string[], icon: string])[] = [
  // 費用、稅、金融（會跟其他關鍵字重疊，先比）
  [["手續費"], "receipt-text"],
  [["差額"], "arrow-left-right"],
  [["稅"], "landmark"],
  [["保險"], "shield-check"],
  [["房貸", "買房"], "key-round"],
  [["貸款", "借款"], "hand-coins"],
  [["銀行"], "landmark"],
  [["彩券", "樂透"], "dices"],
  [["紅利", "回饋", "折扣", "點數"], "badge-percent"],
  [["退款", "退貨"], "undo-2"],
  [["紅包"], "gift"],
  [["卡費", "信用卡"], "credit-card"],
  // 餐飲
  [["早餐"], "coffee"],
  [["午餐"], "sandwich"],
  [["晚餐"], "soup"],
  [["咖啡"], "coffee"],
  [["飲料", "手搖"], "cup-soda"],
  [["酒"], "wine"],
  [["點心", "零食", "甜點"], "cookie"],
  [["水果"], "apple"],
  [["貪吃", "宵夜"], "pizza"],
  [["三餐", "飲食", "餐", "食物", "吃"], "utensils"],
  // 交通
  [["goshare", "共享"], "scooter"],
  [["機車"], "motorbike"],
  [["腳踏車", "單車", "自行車", "ubike"], "bike"],
  [["停車"], "square-parking"],
  [["計程車", "uber", "小黃"], "car-taxi-front"],
  [["高鐵", "火車", "捷運", "台鐵"], "train-front"],
  [["悠遊卡", "公車", "大眾運輸"], "bus"],
  [["加油", "油資"], "fuel"],
  [["機票", "航空"], "plane"],
  [["住宿", "飯店", "旅館"], "bed-double"],
  [["出國", "旅遊", "旅行"], "luggage"],
  [["汽車", "租車"], "car"],
  [["交通"], "bus"],
  // 居住
  [["房租", "租金"], "building-2"],
  [["管理費"], "building"],
  [["電費"], "lightbulb"],
  [["水費"], "droplet"],
  [["天然氣", "瓦斯"], "flame"],
  [["冷氣"], "air-vent"],
  [["網路"], "wifi"],
  [["電話", "電信"], "phone"],
  [["家電", "電器"], "refrigerator"],
  [["傢俱", "家具"], "sofa"],
  [["裝潢", "修繕"], "paint-roller"],
  [["維修"], "wrench"],
  [["日常用品", "日用品"], "shopping-cart"],
  [["家居", "居家"], "house"],
  // 購物、外表
  [["包包"], "handbag"],
  [["耳環", "飾品", "首飾"], "gem"],
  [["鞋"], "footprints"],
  [["衣", "服飾"], "shirt"],
  [["美髮", "剪髮"], "scissors"],
  [["美妝", "保養", "美容"], "sparkles"],
  [["電子", "3c", "手機"], "smartphone"],
  [["禮物"], "gift"],
  [["購物"], "shopping-bag"],
  // 娛樂、嗜好
  [["drawing", "繪畫", "畫"], "brush"],
  [["鉤織", "編織", "手作"], "spool"],
  [["電影"], "clapperboard"],
  [["門票", "票"], "ticket"],
  [["社交", "聚會"], "users"],
  [["遊戲"], "gamepad-2"],
  [["訂閱"], "tv"],
  [["音樂"], "music"],
  [["娛樂"], "party-popper"],
  [["按摩"], "hand-helping"],
  [["會費", "會員"], "id-card"],
  [["教練", "運動", "健身", "器材"], "dumbbell"],
  // 醫療、學習、家人
  [["藥"], "pill"],
  [["門診", "看診", "診所"], "stethoscope"],
  [["醫療"], "heart-pulse"],
  [["學費", "課程", "補習"], "graduation-cap"],
  [["文具"], "pencil"],
  [["書"], "book-open"],
  [["學習", "教育"], "book"],
  [["孝親"], "hand-heart"],
  [["寵物"], "paw-print"],
  [["小孩", "育兒"], "baby"],
  // 收入
  [["薪", "加班"], "briefcase"],
  [["分紅", "年終", "獎金"], "hand-coins"],
  [["利息"], "piggy-bank"],
  [["股利", "股息"], "coins"],
  [["投資"], "trending-up"],
  [["生活費"], "banknote"],
  [["還款"], "coins"],
  [["初始"], "wallet"],
  [["收入"], "wallet"],
  // 收尾
  [["小物", "雜項"], "shapes"],
  [["其他"], "ellipsis"],
];

/** 依名稱猜圖示；猜不到回傳 undefined */
export function suggestCategoryIcon(name: string): string | undefined {
  const lower = name.trim().toLowerCase();
  if (!lower) return undefined;
  return RULES.find(([keywords]) => keywords.some((k) => lower.includes(k)))?.[1];
}

/** 規則用到的全部圖示名稱（給測試檢查都在可選清單內） */
export const SUGGESTED_ICON_NAMES: readonly string[] = [...new Set(RULES.map(([, icon]) => icon))];

/**
 * 幫需要圖示的分類（needsIcon：沒有圖示、圖示不在清單內，或只是預設的 tag）配圖示：先依名稱猜；
 * 子分類猜不到就沿用主分類的圖示（主分類這次也配到的話用配到的），主分類猜不到用 fallback。
 * 回傳要寫回資料庫的分類；已有圖示的不動。
 */
export function assignMissingCategoryIcons(
  categories: readonly Category[],
  needsIcon: (category: Category) => boolean,
  fallback: string,
): Category[] {
  const missing = needsIcon;
  const rootIcon = new Map<string, string>();
  const changed: Category[] = [];
  for (const c of categories.filter((c) => !c.parentId)) {
    const icon = missing(c) ? (suggestCategoryIcon(c.name) ?? fallback) : c.icon!;
    rootIcon.set(c.id, icon);
    if (missing(c)) changed.push({ ...c, icon });
  }
  for (const c of categories.filter((c) => c.parentId && missing(c))) {
    const icon = suggestCategoryIcon(c.name) ?? rootIcon.get(c.parentId!) ?? fallback;
    changed.push({ ...c, icon });
  }
  return changed;
}
