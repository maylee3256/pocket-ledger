# 建置與部署

## 環境變數

複製 `.env.example` 為 `.env.local`。所有變數在 `src/project-library/config/env.ts` 以 zod 驗證，格式錯誤 build 會失敗。

| Key                     | 用途                                     | 範例             |
| ----------------------- | ---------------------------------------- | ---------------- |
| `NEXT_PUBLIC_BASE_PATH` | 部署在子路徑時的前綴；本機與自訂網域留空 | `/pocket-ledger` |
| `NEXT_PUBLIC_APP_NAME`  | App 名稱（標題、主畫面名稱）             | `口袋帳本`       |

## 建置

```bash
npm run build                                   # 輸出 out/
NEXT_PUBLIC_BASE_PATH=/pocket-ledger npm run build   # 模擬 GitHub Pages 子路徑
npm start                                       # 預覽 out/
```

靜態輸出不支援：redirects、rewrites、headers、Server Actions、cookies、動態路由（未列 generateStaticParams）、Cache Components。需要動態參數時用 query string（`/accounts/?id=`）。

## 離線（Service Worker）

- `npm run build` 在 `next build` 之後執行 `scripts/generate-sw.mjs`：掃描 `out/` 產生 `out/sw.js`，內含預先快取清單（已加 basePath）與版本號（所有檔案內容的雜湊）。SW 本體改 `scripts/sw-template.js`。
- 策略：安裝時預先快取全部靜態檔；HTML 導覽 network-first（3 秒逾時或離線退回快取）；其他檔 cache-first。新版部署後版本號改變，新 SW 會接手並刪除舊快取。
- `npm run dev` 不註冊 SW，還會移除同網址先前 `npm start` 留下的 SW 與快取。
- 設定頁「離線與儲存」顯示開啟方式、持久儲存、用量 / 配額與 SW 狀態。

## 部署到 GitHub Pages

1. 建 GitHub repo 並 push。
2. repo Settings → Pages → Source 選「GitHub Actions」。
3. push 到 `main` 即觸發 `.github/workflows/deploy.yml`：lint → test → build（basePath 自動設成 `/<repo 名稱>`）→ 部署。
4. 網址：`https://<帳號>.github.io/<repo 名稱>/`。

改用 Cloudflare Pages：build 指令 `npm run build`、輸出目錄 `out`、`NEXT_PUBLIC_BASE_PATH` 留空。

## iPhone 安裝

1. Safari 開部署網址 → 分享 → 加入主畫面。
2. 之後一律從主畫面圖示開啟。主畫面版與 Safari 的資料彼此獨立，不要在 Safari 裡記帳。

## App icon

`public/icon/` 目前是占位圖。換成正式圖時保留檔名與尺寸：`icon-192.png`、`icon-512.png`、`icon-maskable-512.png`（主體留在中間 80% 安全區）、`apple-touch-icon.png`（180）、`favicon-32.png`。

## 疑難排解

- **型別錯誤說 Route 不符**：路由型別由 Next 產生，新增頁面後跑 `npm run typecheck` 或重開 `npm run dev`。
- **Pages 上樣式或 JS 404**：確認 build 時有設 `NEXT_PUBLIC_BASE_PATH`，且 `out/.nojekyll` 存在。
- **畫面一直是舊版**：SW 會在下次開啟或切回前景時檢查 `sw.js`，新版安裝完成後再開一次就是新版。急用時可在 Safari 設定 → 進階 → 網站資料刪除該網站（會一併刪除帳目，先匯出備份）。
