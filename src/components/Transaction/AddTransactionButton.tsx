"use client";

import { Plus } from "lucide-react";
import { cn } from "@/libs/shared-library/utils";
import { useTransactionForm } from "./TransactionFormProvider";

/** 底部分頁列中間的「＋」：任何分頁一鍵開啟記帳表單 */
export function AddTransactionButton({ className }: { className?: string }) {
  const openTransactionForm = useTransactionForm();
  return (
    <button
      type="button"
      aria-label="記一筆"
      onClick={() => openTransactionForm()}
      className={cn(
        "flex size-12 touch-manipulation items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition-transform outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-95",
        className,
      )}
    >
      <Plus className="size-6" aria-hidden />
    </button>
  );
}
