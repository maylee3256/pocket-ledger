import { z } from "zod";

/**
 * 前端可用的環境變數，集中在這裡用 zod 驗證。
 * 格式不對時 build（預先產生頁面）就會失敗，不會等到使用者打開才壞掉。
 * 注意：Next 只會在 build 時替換「寫死的」process.env.NEXT_PUBLIC_XXX，
 * 所以這裡要逐一列出，不能用 process.env 整包丟進 parse。
 */
const envSchema = z.object({
  NEXT_PUBLIC_BASE_PATH: z
    .string()
    .regex(/^(\/[\w.-]+)*$/, "要是空字串或像 /pocket-ledger 這樣以 / 開頭、結尾不加 /")
    .default(""),
  NEXT_PUBLIC_APP_NAME: z.string().min(1).default("口袋帳本"),
});

export const env = envSchema.parse({
  NEXT_PUBLIC_BASE_PATH: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
  NEXT_PUBLIC_APP_NAME: process.env.NEXT_PUBLIC_APP_NAME || undefined,
});
