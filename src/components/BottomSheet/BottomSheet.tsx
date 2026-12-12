"use client";

import type { ComponentProps, ReactNode } from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/libs/design-system/components/sheet";
import { cn } from "@/libs/shared-library/utils";
import { useKeyboardInset } from "./useKeyboardInset";

/**
 * App 共用的底部表單（T01 決定）。建立在 design-system 的 Sheet（Radix Dialog）上，多處理手機的細節：
 *
 * - iOS 安全區：鍵盤沒開時底部留 Home 指示條的高度；高度上限扣掉瀏海，不會頂到狀態列。
 * - 鍵盤彈出：依 visualViewport 把整張表單推到鍵盤上方，並縮小高度上限（useKeyboardInset）。
 * - 捲動鎖定：Radix 開啟時鎖住背後頁面（含 iOS 的 touchmove）；表單內只有 BottomSheetBody 會捲，
 *   overscroll-contain 避免捲到底時帶動背後頁面或觸發下拉重新整理。
 *
 * 版面：標題列固定在上、BottomSheetBody 可捲動、BottomSheetFooter 固定在下（放主要按鈕或數字鍵盤）。
 * 內容需要 <form> 包住 Body 與 Footer 時，form 加上 `className="flex min-h-0 flex-1 flex-col"`。
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  description,
  headerActions,
  children,
  className,
  size = "auto",
  onOpenAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * auto：依內容高度；full：固定為可用高度上限。內容會切換（例如支出／轉帳欄位不同）時用 full，
   * 表單高度才不會跳動，底部按鈕或鍵盤也固定在同一位置。
   */
  size?: "auto" | "full";
  title: ReactNode;
  /** 只給螢幕閱讀器（視覺上隱藏）；省略時用標題 */
  description?: ReactNode;
  /** 標題列右側、關閉鈕左邊的額外按鈕 */
  headerActions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Radix 預設會聚焦第一個可聚焦元素；表單不想一開就叫出系統鍵盤時可 preventDefault */
  onOpenAutoFocus?: ComponentProps<typeof SheetContent>["onOpenAutoFocus"];
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {/* Radix 關閉（動畫結束）後會卸載內容：表單草稿自然重設，visualViewport 監聽也一起移除 */}
      <BottomSheetContent
        open={open}
        title={title}
        description={description}
        headerActions={headerActions}
        className={className}
        size={size}
        onOpenAutoFocus={onOpenAutoFocus}
      >
        {children}
      </BottomSheetContent>
    </Sheet>
  );
}

function BottomSheetContent({
  open,
  title,
  description,
  headerActions,
  children,
  className,
  size,
  onOpenAutoFocus,
}: {
  open: boolean;
  size: "auto" | "full";
  title: ReactNode;
  description?: ReactNode;
  headerActions?: ReactNode;
  children: ReactNode;
  className?: string;
  onOpenAutoFocus?: ComponentProps<typeof SheetContent>["onOpenAutoFocus"];
}) {
  const keyboardInset = useKeyboardInset(open);
  const keyboardOpen = keyboardInset > 0;
  // 1rem 留給頂端露出背後畫面，讓人知道這是可以關掉的浮層
  const available = `calc(100dvh - ${keyboardInset}px - env(safe-area-inset-top) - 1rem)`;

  return (
    <SheetContent
      side="bottom"
      showCloseButton={false}
      onOpenAutoFocus={onOpenAutoFocus}
      data-keyboard-open={keyboardOpen || undefined}
      style={{
        bottom: keyboardInset,
        maxHeight: available,
        // Sheet 的 h-auto 是 data-[side=bottom] 選擇器，class 蓋不過，用 inline style
        height: size === "full" ? available : undefined,
      }}
      className={cn(
        "mx-auto max-w-md gap-0 rounded-t-2xl border-x",
        keyboardOpen ? "pb-0" : "pb-safe",
        className,
      )}
    >
      {/* 裝飾用的把手；目前不支援拖曳關閉，點背景或關閉鈕關掉 */}
      <div aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted" />
      <div className="flex shrink-0 items-center gap-2 px-4 pt-1 pb-2">
        <SheetTitle className="min-w-0 flex-1 truncate text-base font-semibold">{title}</SheetTitle>
        {headerActions}
        <SheetClose asChild>
          <Button variant="ghost" size="icon" aria-label="關閉">
            <XIcon />
          </Button>
        </SheetClose>
      </div>
      {/* Radix 沒有 Description 會在 console 警告 */}
      <SheetDescription className="sr-only">{description ?? title}</SheetDescription>
      {children}
    </SheetContent>
  );
}

/** 可捲動的內容區 */
export function BottomSheetBody({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="bottom-sheet-body"
      className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3", className)}
      {...props}
    />
  );
}

/** 固定在底部的區塊：主要按鈕或數字鍵盤 */
export function BottomSheetFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="bottom-sheet-footer"
      className={cn("shrink-0 border-t bg-popover px-3 pt-2 pb-2", className)}
      {...props}
    />
  );
}
