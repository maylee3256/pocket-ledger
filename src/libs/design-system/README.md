# design-system

本專案的元件庫，之後可抽成獨立套件給其他專案共用。

## 結構

| 路徑              | 內容                                                                           |
| ----------------- | ------------------------------------------------------------------------------ |
| `tokens.css`      | 色彩、圓角、字型、明暗模式（Tailwind v4 `@theme`），顏色的唯一來源             |
| `accentColors.ts` | 可切換的強調色色票（`<html data-accent>`），與 `tokens.css` 同步、測試驗對比度 |
| `components/`     | 元件。由 `npx shadcn@latest add <name>` 產生後可直接改                         |
| `index.ts`        | 統一出口                                                                       |

## 新增元件

```bash
npx shadcn@latest add dialog
```

`components.json` 已把輸出位置設到這個資料夾。加完記得在 `index.ts` export。

## 規則

- 只放純視覺、沒有記帳業務語意的元件。帶業務邏輯的放 `src/components/<領域>/`。
- 不 import `src/app`、`src/components`、`src/project-library`。
- 顏色一律用 tokens（`bg-primary`、`text-muted-foreground`），不寫死色碼。
- 改主色只改 `tokens.css` 的 `:root` 與 `.dark`。
- 強調色（`--primary`、`--primary-foreground`、`--ring`）新增或調整時，`accentColors.ts` 與 `tokens.css` 的 `[data-accent]` 區塊要一起改；`accentColors.test.ts` 會擋數值不一致與對比度不足（文字 4.5:1、對底色 3:1）。
