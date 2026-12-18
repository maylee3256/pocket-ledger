"use client";

import { useRef, useState, type CSSProperties, type PointerEvent } from "react";

interface DragState {
  listKey: string;
  id: string;
  fromIndex: number;
  toIndex: number;
  /** 指標從按下到現在的垂直位移 */
  dy: number;
  /** 被拖那一列的高度加上列與列的間距，其他列讓位時位移這麼多 */
  step: number;
}

interface DragSession {
  startY: number;
  /** 按下時同一清單每一列的中線（viewport 座標） */
  centers: number[];
}

/**
 * 拖曳排序（同一個 <ul> 內）：只有把手（handle）能啟動拖曳，列本身照常可點。
 * 用 pointer events，滑鼠與觸控共用；把手要設 touch-action: none，手機上按住把手才不會捲動頁面。
 * 每一列需帶 data-drag-row（只看清單的直接子元素，巢狀清單互不干擾），hook 依按下時的版面計算落點；放開後呼叫 onDrop(id, toIndex)。
 */
export function useDragReorder(onDrop: (id: string, toIndex: number) => void) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const session = useRef<DragSession | null>(null);

  function handleProps(listKey: string, id: string, index: number) {
    return {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        if (e.button !== 0) return;
        const row = e.currentTarget.closest<HTMLElement>("[data-drag-row]");
        const list = row?.parentElement;
        if (!row || !list) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const rows = [...list.querySelectorAll<HTMLElement>(":scope > [data-drag-row]")];
        const rects = rows.map((r) => r.getBoundingClientRect());
        const gap = rects.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 0;
        session.current = {
          startY: e.clientY,
          centers: rects.map((rect) => rect.top + rect.height / 2),
        };
        setDrag({
          listKey,
          id,
          fromIndex: index,
          toIndex: index,
          dy: 0,
          step: row.getBoundingClientRect().height + gap,
        });
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        const s = session.current;
        if (!s || !drag || drag.id !== id) return;
        const dy = e.clientY - s.startY;
        const center = s.centers[drag.fromIndex] + dy;
        // 落點 = 其他列中線在被拖列中線之上的數量
        const toIndex = s.centers.filter((c, i) => i !== drag.fromIndex && c < center).length;
        setDrag({ ...drag, dy, toIndex });
      },
      onPointerUp() {
        if (drag && drag.id === id && drag.toIndex !== drag.fromIndex) {
          onDrop(id, drag.toIndex);
        }
        session.current = null;
        setDrag(null);
      },
      onPointerCancel() {
        session.current = null;
        setDrag(null);
      },
    };
  }

  /** 列的位移樣式：被拖的列跟著指標，其他列在落點範圍內讓出位置 */
  function rowStyle(listKey: string, id: string, index: number): CSSProperties | undefined {
    if (!drag || drag.listKey !== listKey) return undefined;
    if (drag.id === id) {
      return {
        transform: `translateY(${drag.dy}px)`,
        position: "relative",
        zIndex: 10,
      };
    }
    let shift = 0;
    if (drag.fromIndex < index && index <= drag.toIndex) shift = -drag.step;
    if (drag.toIndex <= index && index < drag.fromIndex) shift = drag.step;
    return { transform: `translateY(${shift}px)`, transition: "transform 150ms ease" };
  }

  return { draggingId: drag?.id, handleProps, rowStyle };
}
