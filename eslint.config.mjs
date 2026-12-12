import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// 分層規則：下層不可 import 上層（app → components → project-library → libs）
const noImport = (...groups) => ({
  "no-restricted-imports": [
    "error",
    {
      patterns: groups.map((g) => ({
        group: [g],
        message: "下層不可 import 上層，見 README 的相依方向。",
      })),
    },
  ],
});

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/project-library/**"],
    rules: noImport("@/app/*", "@/components/*"),
  },
  {
    files: ["src/libs/**"],
    rules: noImport("@/app/*", "@/components/*", "@/project-library/*"),
  },
  // .claude/worktrees 是 Agent 的 git worktree（各自有 .next、out），不屬於本專案原始碼
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", ".claude/**"]),
]);

export default eslintConfig;
