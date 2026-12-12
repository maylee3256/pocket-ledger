"use client";

import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { cn } from "@/libs/shared-library/utils";

/** 露出的「刪除」寬度 */
const ACTION_WIDTH = 80;
/** 移動超過這個距離才判斷方向；太小會把垂直捲動的手抖當成橫滑 */
const LOCK_DISTANCE = 10;
/** 從螢幕左緣這個範圍內開始的觸控不處理，留給 iOS 邊緣返回手勢 */
const EDGE_GUARD = 24;
/** 放開時拉超過列寬的這個比例就直接刪除（iOS 的整列滑到底） */
const FULL_SWIPE_RATIO = 0.6;

type Gesture =
  | { mode: "idle" }
  | { mode: "pending"; x: number; y: number; base: number; id: number }
  | { mode: "drag"; x: number; base: number; id: number };

/**
 * 左滑露出「刪除」（L04）。
 *
 * - 與垂直捲動不打架：內容層 touch-action: pan-y，垂直方向交給瀏覽器捲動（會送 pointercancel）；
 *   移動超過 LOCK_DISTANCE 且水平分量明顯較大，才鎖定成橫滑。
 * - 不誤觸 iOS 返回：從左緣 EDGE_GUARD 內開始的觸控不處理；關著的列往右滑也不處理。
 * - 滑過之後的 click 會被吃掉，不會順便打開編輯；開著時點內容是「收回」。
 * - 這只是捷徑：刪除也可以在編輯表單做（鍵盤、VoiceOver 使用者走那條路）。
 *   關著時「刪除」按鈕不渲染，不會在 Tab 順序或朗讀裡多出一顆看不見的按鈕。
 */
export function SwipeToDelete({
  rowId,
  open,
  onOpenChange,
  onDelete,
  deleteLabel,
  children,
}: {
  /** 列表用它判斷「點在開著的那一列以外」 */
  rowId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 回傳是否真的刪掉；false 時這一列滑回原位 */
  onDelete: () => Promise<boolean>;
  /** 刪除按鈕的無障礙名稱，例如「刪除 午餐」 */
  deleteLabel: string;
  children: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture>({ mode: "idle" });
  // 這次手勢有滑動過：接下來的 click 不算點擊
  const swallowClick = useRef(false);
  const [dragOffset, setDragOffset] = useState<number>();
  /** 刪除中：整列滑出畫面的距離（列寬）；在事件裡量好存起來，render 不讀 ref */
  const [removingOffset, setRemovingOffset] = useState<number>();

  const restingOffset = open ? -ACTION_WIDTH : 0;
  const rowWidth = () => rowRef.current?.offsetWidth ?? 0;
  const removing = removingOffset !== undefined;
  const offset = removingOffset ?? dragOffset ?? restingOffset;
  const dragging = dragOffset !== undefined;

  async function runDelete() {
    setRemovingOffset(-rowWidth());
    // 刪除成功時這一列會隨重新查詢消失（復原後是新的一列），維持滑出狀態才不會閃回來；
    // 失敗時回到原位
    if (!(await onDelete())) {
      setRemovingOffset(undefined);
      onOpenChange(false);
    }
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    swallowClick.current = false;
    if (removing || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (e.pointerType !== "mouse" && e.clientX < EDGE_GUARD) return;
    gesture.current = {
      mode: "pending",
      x: e.clientX,
      y: e.clientY,
      base: restingOffset,
      id: e.pointerId,
    };
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (g.mode === "idle" || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x;
    if (g.mode === "pending") {
      const dy = e.clientY - g.y;
      if (Math.hypot(dx, dy) < LOCK_DISTANCE) return;
      // 關著時只接受往左；開著時左右都可以（往右是收回）
      const horizontal = Math.abs(dx) > Math.abs(dy) * 1.5 && (dx < 0 || g.base < 0);
      if (!horizontal) {
        gesture.current = { mode: "idle" };
        return;
      }
      gesture.current = { mode: "drag", x: e.clientX, base: g.base, id: g.id };
      e.currentTarget.setPointerCapture(e.pointerId);
      swallowClick.current = true;
      return;
    }
    const raw = g.base + (e.clientX - g.x);
    // 超出最右（0）時不動；往左可以拉到整列寬，超過露出寬度後才有整列刪除
    setDragOffset(Math.max(-rowWidth(), Math.min(0, raw)));
  }

  function handlePointerUp(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    gesture.current = { mode: "idle" };
    if (g.mode !== "drag" || g.id !== e.pointerId) return;
    const final = dragOffset ?? g.base;
    setDragOffset(undefined);
    const width = rowWidth();
    if (width > 0 && -final > width * FULL_SWIPE_RATIO) {
      void runDelete();
      return;
    }
    onOpenChange(-final > ACTION_WIDTH / 2);
  }

  function handlePointerCancel() {
    // 瀏覽器接手垂直捲動：回到原本開或關的狀態
    gesture.current = { mode: "idle" };
    setDragOffset(undefined);
  }

  const revealed = offset < 0 || open;

  return (
    <div ref={rowRef} data-swipe-row={rowId} className="relative overflow-hidden">
      {revealed && (
        <div
          className="absolute inset-y-0 right-0 flex bg-destructive"
          style={{ width: Math.max(ACTION_WIDTH, -offset) }}
        >
          <button
            type="button"
            aria-label={deleteLabel}
            onClick={() => void runDelete()}
            className="flex h-full w-full flex-col items-end justify-center px-5 text-xs font-medium text-background outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
          >
            <span className="flex w-10 flex-col items-center gap-0.5">
              <Trash2 className="size-5" aria-hidden />
              刪除
            </span>
          </button>
        </div>
      )}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onClickCapture={(e) => {
          if (!swallowClick.current && !open) return;
          // 滑動後的 click，或開著時點內容（收回）：都不要觸發編輯
          e.preventDefault();
          e.stopPropagation();
          swallowClick.current = false;
          if (open) onOpenChange(false);
        }}
        style={{ transform: offset ? `translate3d(${offset}px,0,0)` : undefined }}
        className={cn(
          "relative touch-pan-y bg-card select-none [-webkit-touch-callout:none]",
          !dragging && "transition-transform duration-200 ease-out motion-reduce:transition-none",
        )}
      >
        {children}
      </div>
    </div>
  );
}
