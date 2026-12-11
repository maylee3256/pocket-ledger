import {
  Apple,
  Award,
  Baby,
  Banknote,
  Beer,
  Bike,
  Book,
  BookOpen,
  Briefcase,
  Building2,
  Bus,
  Car,
  CarTaxiFront,
  CircleEllipsis,
  Clapperboard,
  Coffee,
  Coins,
  Cookie,
  CreditCard,
  CupSoda,
  Dog,
  Droplet,
  Dumbbell,
  Ellipsis,
  Film,
  Flame,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  Hammer,
  HandCoins,
  Heart,
  HeartPulse,
  House,
  Landmark,
  Lightbulb,
  Music,
  Palette,
  PartyPopper,
  PawPrint,
  PiggyBank,
  Pill,
  Pizza,
  Plane,
  ReceiptText,
  Sandwich,
  Scissors,
  Shapes,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Soup,
  Sparkles,
  Stethoscope,
  Tag,
  Ticket,
  TrainFront,
  TrendingUp,
  Tv,
  Undo2,
  Users,
  Utensils,
  Wallet,
  Wifi,
  Wine,
  Wrench,
  type LucideIcon,
} from "lucide-react";

/**
 * 分類可選的圖示。資料庫的 Category.icon 存 lucide 的 kebab-case 名稱字串（例如 "utensils"），
 * 不存元件，備份檔才能跨版本讀；這裡把名稱對到元件。
 * 名稱以 lucide-react/dynamic 的 iconNames 為準（測試會檢查），並涵蓋 F04 預設分類用到的全部名稱。
 * 用靜態 import 而不是 DynamicIcon：DynamicIcon 會把五千多個圖示都變成延遲載入的 chunk，
 * 離線 PWA 不能在記帳時才去抓圖示；清單外的名稱顯示預設圖示。
 * 新增圖示：在 CATEGORY_ICONS 加一行即可，分類管理頁與記帳表單（T01）都會看到。
 */
export interface CategoryIconOption {
  name: string;
  /** 給螢幕閱讀器與 title 用 */
  label: string;
  icon: LucideIcon;
}

export const CATEGORY_ICONS = [
  { name: "utensils", label: "餐點", icon: Utensils },
  { name: "coffee", label: "咖啡", icon: Coffee },
  { name: "cookie", label: "點心", icon: Cookie },
  { name: "cup-soda", label: "飲料", icon: CupSoda },
  { name: "soup", label: "湯麵", icon: Soup },
  { name: "sandwich", label: "輕食", icon: Sandwich },
  { name: "pizza", label: "披薩", icon: Pizza },
  { name: "apple", label: "水果", icon: Apple },
  { name: "beer", label: "啤酒", icon: Beer },
  { name: "wine", label: "酒", icon: Wine },
  { name: "shopping-cart", label: "日用品", icon: ShoppingCart },
  { name: "shopping-bag", label: "購物", icon: ShoppingBag },
  { name: "shirt", label: "服飾", icon: Shirt },
  { name: "scissors", label: "美髮", icon: Scissors },
  { name: "sparkles", label: "美容", icon: Sparkles },
  { name: "gift", label: "禮物", icon: Gift },
  { name: "bus", label: "公車", icon: Bus },
  { name: "train-front", label: "捷運火車", icon: TrainFront },
  { name: "car-taxi-front", label: "計程車", icon: CarTaxiFront },
  { name: "car", label: "汽車", icon: Car },
  { name: "fuel", label: "加油", icon: Fuel },
  { name: "bike", label: "單車", icon: Bike },
  { name: "plane", label: "旅行", icon: Plane },
  { name: "building-2", label: "房租", icon: Building2 },
  { name: "house", label: "居家", icon: House },
  { name: "lightbulb", label: "電費", icon: Lightbulb },
  { name: "droplet", label: "水費", icon: Droplet },
  { name: "flame", label: "瓦斯", icon: Flame },
  { name: "wifi", label: "網路", icon: Wifi },
  { name: "smartphone", label: "手機", icon: Smartphone },
  { name: "tv", label: "訂閱", icon: Tv },
  { name: "wrench", label: "維修", icon: Wrench },
  { name: "hammer", label: "工具", icon: Hammer },
  { name: "heart-pulse", label: "醫療", icon: HeartPulse },
  { name: "pill", label: "藥品", icon: Pill },
  { name: "stethoscope", label: "看診", icon: Stethoscope },
  { name: "dumbbell", label: "運動", icon: Dumbbell },
  { name: "gamepad-2", label: "遊戲", icon: Gamepad2 },
  { name: "clapperboard", label: "影音", icon: Clapperboard },
  { name: "film", label: "電影", icon: Film },
  { name: "music", label: "音樂", icon: Music },
  { name: "ticket", label: "票券", icon: Ticket },
  { name: "palette", label: "嗜好", icon: Palette },
  { name: "book", label: "學習", icon: Book },
  { name: "book-open", label: "書籍", icon: BookOpen },
  { name: "graduation-cap", label: "教育", icon: GraduationCap },
  { name: "baby", label: "育兒", icon: Baby },
  { name: "dog", label: "寵物", icon: Dog },
  { name: "paw-print", label: "毛孩", icon: PawPrint },
  { name: "users", label: "社交", icon: Users },
  { name: "heart", label: "家人", icon: Heart },
  { name: "party-popper", label: "活動", icon: PartyPopper },
  { name: "shield-check", label: "保險", icon: ShieldCheck },
  { name: "receipt-text", label: "帳單", icon: ReceiptText },
  { name: "credit-card", label: "卡費", icon: CreditCard },
  { name: "landmark", label: "稅金", icon: Landmark },
  { name: "award", label: "獎勵", icon: Award },
  { name: "undo-2", label: "退款", icon: Undo2 },
  { name: "briefcase", label: "薪資", icon: Briefcase },
  { name: "banknote", label: "現金", icon: Banknote },
  { name: "coins", label: "零錢", icon: Coins },
  { name: "hand-coins", label: "獎金", icon: HandCoins },
  { name: "trending-up", label: "投資", icon: TrendingUp },
  { name: "piggy-bank", label: "儲蓄", icon: PiggyBank },
  { name: "wallet", label: "錢包", icon: Wallet },
  { name: "shapes", label: "雜項", icon: Shapes },
  { name: "ellipsis", label: "更多", icon: Ellipsis },
  { name: "tag", label: "一般", icon: Tag },
  { name: "circle-ellipsis", label: "其他", icon: CircleEllipsis },
] as const satisfies readonly CategoryIconOption[];

export type CategoryIconName = (typeof CATEGORY_ICONS)[number]["name"];

/** 沒選圖示或名稱不在清單內（例如舊備份）時顯示 */
export const FALLBACK_CATEGORY_ICON: CategoryIconName = "tag";

const ICON_BY_NAME = new Map<string, LucideIcon>(CATEGORY_ICONS.map((o) => [o.name, o.icon]));

export function isCategoryIconName(name: string | undefined): name is CategoryIconName {
  return name !== undefined && ICON_BY_NAME.has(name);
}

export function getCategoryIcon(name: string | undefined): LucideIcon {
  return (name && ICON_BY_NAME.get(name)) || Tag;
}
