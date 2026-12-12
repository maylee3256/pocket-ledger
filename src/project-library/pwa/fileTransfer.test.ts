import { describe, expect, it, vi } from "vitest";
import { saveFile, ShareNeedsGestureError, type FileTransferEnv } from "./fileTransfer";

const file = new File(["{}"], "backup.json", { type: "application/json" });

function env(overrides: Partial<FileTransferEnv> = {}) {
  return { download: vi.fn(), ...overrides } satisfies FileTransferEnv;
}

const domError = (name: string) => Object.assign(new Error(name), { name });

describe("saveFile", () => {
  it("可分享檔案時用分享選單，只傳 files", async () => {
    const e = env({ share: vi.fn().mockResolvedValue(undefined), canShare: () => true });
    expect(await saveFile(file, e)).toBe("shared");
    expect(e.share).toHaveBeenCalledWith({ files: [file] });
    expect(e.download).not.toHaveBeenCalled();
  });

  it("使用者關掉分享選單 → cancelled，不下載", async () => {
    const e = env({
      share: vi.fn().mockRejectedValue(domError("AbortError")),
      canShare: () => true,
    });
    expect(await saveFile(file, e)).toBe("cancelled");
    expect(e.download).not.toHaveBeenCalled();
  });

  it("失去點按授權 → ShareNeedsGestureError", async () => {
    const e = env({
      share: vi.fn().mockRejectedValue(domError("NotAllowedError")),
      canShare: () => true,
    });
    await expect(saveFile(file, e)).rejects.toThrow(ShareNeedsGestureError);
    expect(e.download).not.toHaveBeenCalled();
  });

  it("其他分享錯誤改用下載", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const e = env({
      share: vi.fn().mockRejectedValue(domError("DataError")),
      canShare: () => true,
    });
    expect(await saveFile(file, e)).toBe("downloaded");
    expect(e.download).toHaveBeenCalledWith(file);
  });

  it("不支援分享檔案（無 share 或 canShare 回 false）→ 下載", async () => {
    const noShare = env();
    expect(await saveFile(file, noShare)).toBe("downloaded");
    const cannot = env({ share: vi.fn(), canShare: () => false });
    expect(await saveFile(file, cannot)).toBe("downloaded");
    expect(cannot.share).not.toHaveBeenCalled();
  });
});
