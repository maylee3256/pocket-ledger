import { Suspense } from "react";
import { AccountDetail } from "./_components/AccountDetail";

/**
 * 帳戶明細（A06）：/accounts/detail?id=<帳戶 id>。
 * 靜態輸出不支援動態路由，帳戶 id 放 query string；AccountDetail 用 useSearchParams 讀，
 * 外面包 Suspense，頁面殼仍能靜態產生，不會整頁退成用戶端渲染。
 */
export default function Page() {
  return (
    <Suspense>
      <AccountDetail />
    </Suspense>
  );
}
