import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AppShell } from "@/components/Layout/AppShell";
import { PwaRegistrar } from "@/components/Pwa/PwaRegistrar";
import { appConfig, withBasePath } from "@/project-library/config/appConfig";
import { AppProvider } from "@/project-library/contexts";
import { accentInitScript } from "@/project-library/contexts/AccentColorProvider";
import { themeInitScript } from "@/project-library/contexts/ThemeProvider";
import "@/styles/globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: appConfig.appName,
  description: "本機優先的個人記帳工具",
  // public/ 的檔案不會自動加 basePath，manifest 與 icon 要自己加
  manifest: withBasePath("/manifest.webmanifest"),
  icons: {
    icon: withBasePath("/icon/favicon-32.png"),
    apple: withBasePath("/icon/apple-touch-icon.png"),
  },
  // iOS「加入主畫面」後以全螢幕 App 方式開啟
  appleWebApp: {
    capable: true,
    title: appConfig.appName,
    statusBarStyle: "default",
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // 讓內容延伸到瀏海區，再用 safe-area padding 避開
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="zh-Hant-TW"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      // themeInitScript / accentInitScript 會在 hydrate 前改 <html> 的 class 與 data-accent
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <script dangerouslySetInnerHTML={{ __html: accentInitScript }} />
      </head>
      <body className="min-h-full">
        <PwaRegistrar />
        <AppProvider>
          <AppShell>{children}</AppShell>
        </AppProvider>
      </body>
    </html>
  );
}
