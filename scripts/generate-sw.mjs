// build 後執行（見 package.json 的 build）：掃描 out/，產生 out/sw.js。
// 版本號取自所有預先快取檔的內容雜湊：內容沒變就不觸發更新，有變就換新快取。
// 直接 import .ts 靠 Node 24 內建的 type stripping，不需要額外打包工具。
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CACHE_PREFIX,
  SERVICE_WORKER_FILE,
  buildPrecacheList,
  filePathToUrl,
  renderServiceWorker,
  serviceWorkerPaths,
  shouldPrecache,
} from "../src/project-library/pwa/precache.ts";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(root, "out");
// 與 next.config.ts 相同來源；env.ts 已在 build 時驗證過格式
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const files = (await readdir(outDir, { recursive: true, withFileTypes: true }))
  .filter((d) => d.isFile())
  .map((d) => path.relative(outDir, path.join(d.parentPath, d.name)).split(path.sep).join("/"));

const precache = buildPrecacheList(files, basePath);

const versionHash = createHash("sha256");
for (const file of files.filter(shouldPrecache).sort()) {
  const content = await readFile(path.join(outDir, file));
  versionHash.update(`${filePathToUrl(file, basePath)}\n`);
  versionHash.update(createHash("sha256").update(content).digest("hex"));
}
const version = versionHash.digest("hex").slice(0, 12);

const template = await readFile(path.join(root, "scripts", "sw-template.js"), "utf8");
const source = renderServiceWorker(template, {
  version,
  cachePrefix: CACHE_PREFIX,
  scope: serviceWorkerPaths(basePath).scope,
  precache,
});
await writeFile(path.join(outDir, SERVICE_WORKER_FILE), source);

console.info(`sw.js 已產生：版本 ${version}，預先快取 ${precache.length} 個檔案`);
