import type { NextConfig } from "next";

// GitHub Pages 專案頁網址是 https://<user>.github.io/<repo>/，需要 basePath；
// 本機與自訂網域留空。這裡在 Node 端讀取，不經過 env.ts，避免 config 依賴 src。
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const nextConfig: NextConfig = {
  // 沒有伺服器：輸出純靜態檔到 out/，放到任何靜態託管都能當 PWA。
  output: "export",
  // 輸出 xxx/index.html，靜態伺服器才能對應 /xxx/ 路徑。
  trailingSlash: true,
  basePath,
  // 靜態輸出沒有影像最佳化伺服器。
  images: { unoptimized: true },
  // Link 的 href 打錯時，型別檢查就會報錯。
  typedRoutes: true,
  // build 時自動記憶化元件，不必手寫 useMemo/useCallback。
  reactCompiler: true,
  // cacheComponents / partialPrefetching 目前不支援 output: 'export'，所以不開。
  compiler: {
    // production 移除 console，保留 error、info 方便實機排錯。
    removeConsole: process.env.NODE_ENV === "production" ? { exclude: ["error", "info"] } : false,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
