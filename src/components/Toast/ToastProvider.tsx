"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

/**
 * 輕量提示：一次只顯示一則，幾秒後自動消失，顯示在底部分頁列上方。
 * 給「已記一筆」這類存檔回饋用；L04 刪除後的「復原」可用 action。
 */
export interface ToastOptions {
  message: string;
  action?: { label: string; onClick: () => void };
  /** 毫秒，預設 2500；有 action 時建議拉長 */
  duration?: number;
}

interface ToastState extends ToastOptions {
  id: number;
}

interface ToastApi {
  show: (options: ToastOptions) => void;
  dismiss: () => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState>();

  const show = useCallback((options: ToastOptions) => {
    setToast({ ...options, id: Date.now() });
  }, []);
  const dismiss = useCallback(() => setToast(undefined), []);
  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(undefined), toast.duration ?? 2500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-[60] flex justify-center px-4"
      >
        {toast && (
          <div
            key={toast.id}
            className="pointer-events-auto flex max-w-sm animate-in items-center gap-3 rounded-full bg-foreground px-4 py-2 text-sm text-background shadow-lg duration-200 fade-in-0 slide-in-from-bottom-2"
          >
            <span>{toast.message}</span>
            {toast.action && (
              <button
                type="button"
                className="font-semibold text-background underline-offset-2 hover:underline"
                onClick={() => {
                  toast.action?.onClick();
                  setToast(undefined);
                }}
              >
                {toast.action.label}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast 必須在 ToastProvider 內使用");
  return api;
}
