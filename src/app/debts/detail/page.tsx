import { Suspense } from "react";
import { DebtDetail } from "./_components/DebtDetail";

/**
 * 往來對象頁（X03）：/debts/detail?id=<對象帳戶 id>。
 * 靜態輸出不支援動態路由，id 放 query string；外面包 Suspense，頁面殼仍能靜態產生（同 A06、X04）。
 */
export default function Page() {
  return (
    <Suspense>
      <DebtDetail />
    </Suspense>
  );
}
