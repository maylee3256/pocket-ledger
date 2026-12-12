# 口袋帳本（pocket-ledger）

本機優先的個人記帳 PWA。用 iPhone Safari「加入主畫面」安裝，不需要 Apple 開發者帳號；帳目只存在手機上（IndexedDB），不經過伺服器。

需求與里程碑見 [docs/plan.md](docs/plan.md)，建置與部署見 [docs/build-guide.md](docs/build-guide.md)。

## Quick Start

```bash
nvm use            # Node 24（.nvmrc）
npm install
npm run dev        # http://localhost:3000
```

| 指令                | 用途                               |
| ------------------- | ---------------------------------- |
| `npm run dev`       | 開發伺服器（Turbopack）            |
| `npm run build`     | 靜態輸出到 `out/`                  |
| `npm start`         | 本機預覽 `out/`                    |
| `npm run lint`      | ESLint（含分層 import 規則）       |
| `npm run typecheck` | 產生路由型別後跑 `tsc`             |
| `npm test`          | Vitest                             |
| `npm run format`    | Prettier（含 Tailwind class 排序） |

## 技術棧

Next.js 16（App Router、`output: 'export'`、typedRoutes、React Compiler）、React 19、TypeScript（strict）、Tailwind CSS v4、shadcn/ui（Radix）+ lucide-react、zustand、dayjs、zod、Vitest。

## 架構地圖

```text
src/
├─ app/                  # 路由層：只組裝頁面。頁面專屬元件放各頁的 _components/
│  ├─ page.tsx           # 明細（首頁）
│  ├─ reports/ accounts/ settings/
│  ├─ layout.tsx         # viewport、iOS meta、AppProvider、AppShell
│  └─ manifest.ts        # Web App Manifest
├─ components/           # 本專案跨頁共用的業務元件（Layout/…）
├─ project-library/      # 領域核心，不放 UI
│  ├─ config/            # env.ts（zod 驗證）、appConfig.ts、navigation.ts（底部分頁列）
│  ├─ contexts/          # AppProvider、ThemeProvider、zustand/ store
│  ├─ dataTransfer/      # 純函式領域規則 + *.test.ts
│  ├─ enum/              # 常數、localStorage key
│  ├─ fetcher/           # LedgerSource 介面、Dexie 與記憶體實作、schema 版本（ledgerSchema.ts）
│  ├─ interface/         # 型別（ledger.ts 資料模型）
│  └─ pwa/               # Service Worker 註冊、持久儲存、預先快取清單
├─ libs/
│  ├─ shared-library/    # 跨專案共用邏輯（cn 等）
│  └─ design-system/     # 元件庫：tokens.css + shadcn 元件，見其 README
└─ styles/globals.css    # Tailwind 進入點
scripts/                 # build 後產生 out/sw.js（generate-sw.mjs + sw-template.js）
```

### 相依方向

```text
app ──► components ──► libs/design-system
 │          │
 └──────────┴──► project-library ──► libs/shared-library
```

- 下層不可 import 上層：`project-library` 不 import `app`、`components`；`libs` 不 import 任何專案程式。`eslint.config.mjs` 會擋。
- 放哪裡：只有一頁用 → 該頁 `_components/`；兩頁以上 → `components/<領域>/`；純視覺元件 → `libs/design-system`；跨專案邏輯 → `libs/shared-library`。

## 慣例

- 金額一律存整數最小單位，顯示才換算（`dataTransfer/money.ts`）。
- 畫面上的金額一律用 `components/Money`；toast、aria-label、title、圖表軸與 tooltip 用 `useAmountFormatter()`（`contexts/HideAmountsProvider`），隱藏金額（S03）才會一起生效。`src/app`、`src/components` 直接呼叫 `formatAmount` 會被 `Money/moneyUsage.test.ts` 擋下，細節見 `Money.tsx` 開頭註解。
- 新增選單：改 `project-library/config/navigation.ts`，href 打錯會在型別檢查時報錯。
- 新增環境變數：在 `config/env.ts` 的 schema 與 parse 物件各加一行，並補到 `.env.example`。
- 新增 UI 元件：`npx shadcn@latest add <name>`，會輸出到 `libs/design-system/components/`。
- 改資料模型（`interface/ledger.ts`）：新欄位一律可選；要加索引或補舊資料就在 `fetcher/ledgerSchema.ts` 尾端加 Dexie 版本（可帶 `upgrade`）；舊備份還原後不合新規則就把 `LEDGER_BACKUP_FORMAT_VERSION` 加 1、在 `dataTransfer/backupMigration.ts` 加 vN → vN+1 升級函式、存一份新版 fixture 到 `dataTransfer/fixtures/`。完整步驟見 `ledgerSchema.ts` 開頭註解。
- 測試與被測檔同層：`xxx.test.ts`。
- 註解用繁體中文，說明「為什麼」。

## 跟公司專案架構指引的差異

| 指引做法                             | 本專案                             | 原因                       |
| ------------------------------------ | ---------------------------------- | -------------------------- |
| `public/routes.json` + `library.add` | `navigation.ts` + typedRoutes      | 型別安全，icon 直接 import |
| `check-app-config.js`                | `env.ts` 用 zod 驗證               | 變數少，schema 驗證更直接  |
| 三個 submodule                       | `src/libs/` 一般資料夾             | 個人專案，先不拆 repo      |
| antd + FontAwesome                   | shadcn/ui + lucide-react           | 手機 UI、元件原始碼可改    |
| Tailwind 3 preset                    | Tailwind v4 `@theme`（tokens.css） | v4 CSS-first               |
| `strict: false`                      | `strict: true`                     | 帳務靠型別抓錯             |
| zip + ps1/pl 伺服器                  | GitHub Pages                       | 免費 HTTPS 靜態託管        |
