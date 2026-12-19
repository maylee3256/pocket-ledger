// 產生 App icon：`npm run icons`。
// 圖案（墨綠底、白色口袋、上緣露出金色硬幣）只在這裡定義一次：
// 寫出 public/icon/icon.svg 與 icon-maskable.svg 當來源檔，再用 sharp 輸出各尺寸 PNG。
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const iconDir = path.join(root, "public", "icon");

// 只用白、綠兩色：硬幣與口袋都是白色，靠口袋外圈的綠色描邊與硬幣分開
const TEAL = "#0f766e";
const WHITE = "#ffffff";

// 口袋外形：上緣小圓角、底部大圓角的 U 形
const POCKET =
  "M154,236 H358 Q372,236 372,250 V336 A64,64 0 0 1 308,400 H204 A64,64 0 0 1 140,336 V250 Q140,236 154,236 Z";
// 往內縮的縫線
const STITCH = "M160,258 H352 V334 A46,46 0 0 1 306,380 H206 A46,46 0 0 1 160,334 Z";

/**
 * @param {object} opts
 * @param {number} opts.scale 主體縮放（1 時主體約佔畫面 56%）
 * @param {boolean} opts.detail 是否畫縫線與硬幣上的 $（小尺寸關掉以免糊成一團）
 */
function renderSvg({ scale, detail }) {
  const coinDetail = detail
    ? `
    <circle cx="256" cy="194" r="56" fill="none" stroke="${TEAL}" stroke-width="7"/>
    <g fill="none" stroke="${TEAL}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">
      <path d="M256,160 V228"/>
      <path d="M274,176 C268,165 240,164 238,180 C236,196 276,192 274,210 C272,226 242,226 236,214"/>
    </g>`
    : "";
  const pocketDetail = detail
    ? `
    <path d="${STITCH}" fill="none" stroke="${TEAL}" stroke-width="5" stroke-dasharray="14 10" stroke-linecap="round" opacity="0.55"/>`
    : "";

  // 主體上下界約 120–400，中心 260；平移到畫面中心後縮放
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" fill="${TEAL}"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -260)">
    <circle cx="256" cy="194" r="74" fill="${WHITE}"/>${coinDetail}
    <path d="${POCKET}" fill="${WHITE}" stroke="${TEAL}" stroke-width="12" stroke-linejoin="round"/>
    <path d="M140,250 Q140,236 154,236 H358 Q372,236 372,250 V262 H140 Z" fill="${TEAL}" opacity="0.12"/>${pocketDetail}
  </g>
</svg>
`;
}

const iconSvg = renderSvg({ scale: 1, detail: true });
// maskable：系統可能裁成圓形，主體要在中心 80% 的安全區內
const maskableSvg = renderSvg({ scale: 0.82, detail: true });
const faviconSvg = renderSvg({ scale: 1.2, detail: false });

await writeFile(path.join(iconDir, "icon.svg"), iconSvg);
await writeFile(path.join(iconDir, "icon-maskable.svg"), maskableSvg);

const outputs = [
  { file: "icon-512.png", svg: iconSvg, size: 512 },
  { file: "icon-192.png", svg: iconSvg, size: 192 },
  { file: "apple-touch-icon.png", svg: iconSvg, size: 180 },
  { file: "icon-maskable-512.png", svg: maskableSvg, size: 512 },
  { file: "favicon-32.png", svg: faviconSvg, size: 32 },
];

for (const { file, svg, size } of outputs) {
  await sharp(Buffer.from(svg), { density: 72 * (size / 512) * 4 })
    .resize(size, size)
    .png()
    .toFile(path.join(iconDir, file));
  console.log(`icon: ${file} (${size}×${size})`);
}
