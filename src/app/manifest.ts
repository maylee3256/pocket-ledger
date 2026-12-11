import type { MetadataRoute } from "next";
import { appConfig, withBasePath } from "@/project-library/config/appConfig";

// 靜態輸出時 build 會產生 out/manifest.webmanifest
export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: appConfig.appName,
    short_name: appConfig.appName,
    description: "本機優先的個人記帳工具",
    lang: "zh-Hant-TW",
    start_url: withBasePath("/"),
    scope: withBasePath("/"),
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0f766e",
    icons: [
      { src: withBasePath("/icon/icon-192.png"), sizes: "192x192", type: "image/png" },
      { src: withBasePath("/icon/icon-512.png"), sizes: "512x512", type: "image/png" },
      {
        src: withBasePath("/icon/icon-maskable-512.png"),
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
