/**
 * 把 App 產生的檔案（備份 JSON、CSV）交給使用者存檔。只在瀏覽器呼叫。
 *
 * iOS 主畫面 App 裡 <a download> 很不可靠（常常只開預覽、沒有存檔選項），
 * 所以優先用 Web Share API 開分享選單，使用者選「儲存到檔案」就能存進「檔案」App；
 * 不支援分享檔案的瀏覽器（多數桌機 Firefox 等）才退回 Blob URL 下載。
 */

export type SaveFileResult =
  /** 分享選單完成（例如存到「檔案」App、AirDrop） */
  | "shared"
  /** 走下載；瀏覽器不會告訴我們使用者有沒有取消，一律視為成功 */
  | "downloaded"
  /** 使用者關掉分享選單 */
  | "cancelled";

/**
 * Safari 要求 navigator.share 在使用者點按後短時間內呼叫；準備檔案太久會被拒（NotAllowedError）。
 * 呼叫端收到這個錯誤時，保留檔案、請使用者再按一次按鈕（那一下就是新的點按），再呼叫一次 saveFile。
 */
export class ShareNeedsGestureError extends Error {
  constructor() {
    super("請再按一次以開啟分享選單");
    this.name = "ShareNeedsGestureError";
  }
}

export interface FileTransferEnv {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data: ShareData) => boolean;
  download: (file: File) => void;
}

function browserEnv(): FileTransferEnv {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  return {
    share: nav?.share?.bind(nav),
    canShare: nav?.canShare?.bind(nav),
    download: downloadWithLink,
  };
}

function errorName(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "name" in error
    ? String((error as { name: unknown }).name)
    : undefined;
}

export async function saveFile(
  file: File,
  env: FileTransferEnv = browserEnv(),
): Promise<SaveFileResult> {
  // 只傳 files：iOS 若同時帶 title／text，「儲存到檔案」會多存一個文字檔
  const data: ShareData = { files: [file] };
  if (env.share && env.canShare?.(data)) {
    try {
      await env.share(data);
      return "shared";
    } catch (error) {
      const name = errorName(error);
      if (name === "AbortError") return "cancelled";
      if (name === "NotAllowedError") throw new ShareNeedsGestureError();
      // 其他錯誤（例如檔案類型不被接受）改走下載，至少還拿得到檔案
      console.warn("分享檔案失敗，改用下載", error);
    }
  }
  env.download(file);
  return "downloaded";
}

/** Blob URL + <a download>。URL 延後釋放：iOS 開預覽時還要讀取這個 URL */
export function downloadWithLink(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
