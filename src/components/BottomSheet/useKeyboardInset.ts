"use client";

import { useSyncExternalStore } from "react";

/**
 * iOS Safari 叫出系統鍵盤時不會縮小 layout viewport，`position: fixed; bottom: 0` 的表單會被鍵盤蓋住。
 * visualViewport 是「實際看得到的區域」，用它算出鍵盤佔掉的高度，底部表單再往上推這麼多。
 * 桌機或沒有鍵盤時回 0。
 */
function subscribe(onChange: () => void): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  vv.addEventListener("resize", onChange);
  vv.addEventListener("scroll", onChange);
  return () => {
    vv.removeEventListener("resize", onChange);
    vv.removeEventListener("scroll", onChange);
  };
}

function getSnapshot(): number {
  const vv = window.visualViewport;
  if (!vv) return 0;
  const inset = Math.round(window.innerHeight - vv.height - vv.offsetTop);
  // 小於 50px 多半是網址列伸縮，不當成鍵盤
  return inset > 50 ? inset : 0;
}

const noopSubscribe = () => () => {};
const zero = () => 0;

/** enabled 為 false（表單關著）時不監聽，避免捲動頁面時一直重繪 */
export function useKeyboardInset(enabled = true): number {
  return useSyncExternalStore(
    enabled ? subscribe : noopSubscribe,
    enabled ? getSnapshot : zero,
    zero,
  );
}
