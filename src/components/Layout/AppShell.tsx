import type { ReactNode } from "react";
import { ToastProvider } from "@/components/Toast/ToastProvider";
import { TransactionDeletionProvider } from "@/components/Transaction/TransactionDeletionProvider";
import { TransactionFormProvider } from "@/components/Transaction/TransactionFormProvider";
import { BottomTabBar } from "./BottomTabBar";

/**
 * 手機版外框：內容區 + 固定在底部的分頁列。寬螢幕時置中限制寬度。
 * 記帳表單（T01）掛在這裡，任何分頁都能用 useTransactionForm() 開啟；
 * 刪除（L04）也掛在這裡，表單與列表共用同一個「復原」。
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <TransactionDeletionProvider>
        <TransactionFormProvider>
          <div className="mx-auto flex min-h-dvh max-w-md flex-col">
            {/* 底部留出分頁列高度，內容才不會被擋住 */}
            <main className="flex-1 pb-[calc(4rem+env(safe-area-inset-bottom))]">{children}</main>
            <BottomTabBar />
          </div>
        </TransactionFormProvider>
      </TransactionDeletionProvider>
    </ToastProvider>
  );
}
