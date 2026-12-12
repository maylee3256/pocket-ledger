"use client";

import { useEffect } from "react";
import { registerServiceWorker, requestPersistentStorage } from "@/project-library/pwa/browser";

/** 每次開啟 App 註冊 Service Worker、要求持久儲存。不渲染任何東西。 */
export function PwaRegistrar() {
  useEffect(() => {
    registerServiceWorker().catch((error) => console.error("Service Worker 註冊失敗", error));
    requestPersistentStorage().catch((error) => console.error("要求持久儲存失敗", error));
  }, []);
  return null;
}
