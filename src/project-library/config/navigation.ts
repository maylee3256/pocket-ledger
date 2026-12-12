import type { Route } from "next";
import { ChartPie, ReceiptText, Settings, WalletCards, type LucideIcon } from "lucide-react";

export type NavItem = {
  /** typedRoutes：只能填實際存在的路由，打錯會在型別檢查時報錯 */
  href: Route;
  label: string;
  icon: LucideIcon;
};

/**
 * 底部分頁列的選單。取代舊專案的 public/routes.json：
 * icon 直接 import 元件，不必另外註冊；路由有型別檢查。
 */
export const NAV_ITEMS = [
  { href: "/", label: "明細", icon: ReceiptText },
  { href: "/accounts", label: "帳戶", icon: WalletCards },
  { href: "/reports", label: "報表", icon: ChartPie },
  { href: "/settings", label: "設定", icon: Settings },
] as const satisfies readonly NavItem[];
