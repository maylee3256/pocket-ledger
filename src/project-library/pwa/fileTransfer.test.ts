import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveFile, ShareNeedsGestureError, type FileTransferEnv } from "./fileTransfer";

const file = new File(["{}"], "backup.json", { type: "application/json" });

function env(overrides: Partial<FileTransferEnv> = {}) {
  return { download: vi.fn(), ...overrides } satisfies FileTransferEnv;
}

const domError = (name: string) => Object.assign(new Error(name), { name });

function stubDevice(userAgent: string, platform: string, maxTouchPoints: number) {
  vi.stubGlobal("navigator", { userAgent, platform, maxTouchPoints });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("saveFile：iPhone／iPad", () => {
  beforeEach(() => stubDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", "iPhone", 5));

  it("iPadOS（userAgent 像 Mac、可觸控）也用分享選單", async () => {
    stubDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 5);
    const e = env({ share: vi.fn().mockResolvedValue(undefined), canShare: () => true });
    expect(await saveFile(file, e)).toBe("shared");
  });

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

describe("saveFile：電腦一律直接下載", () => {
  it.each([
    ["Mac Chrome", "Mozilla/5.0 (Macintosh) Chrome/140 Safari/537.36", "MacIntel"],
    ["Mac Safari", "Mozilla/5.0 (Macintosh) Version/18.0 Safari/605.1.15", "MacIntel"],
    ["Mac Edge", "Mozilla/5.0 (Macintosh) Chrome/140 Safari/537.36 Edg/140", "MacIntel"],
    ["Windows Chrome", "Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537.36", "Win32"],
    ["Windows Edge", "Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537.36 Edg/140", "Win32"],
  ])("%s：即使支援分享也不開分享選單", async (_, userAgent, platform) => {
    stubDevice(userAgent, platform, 0);
    const e = env({ share: vi.fn(), canShare: () => true });
    expect(await saveFile(file, e)).toBe("downloaded");
    expect(e.download).toHaveBeenCalledWith(file);
    expect(e.share).not.toHaveBeenCalled();
  });
});
