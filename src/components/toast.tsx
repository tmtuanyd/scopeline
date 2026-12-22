"use client";

import { createContext, use, useCallback, useRef, useState, type ReactNode } from "react";

type Toast = { id: number; tone: "info" | "error"; message: string; action: { label: string; run: () => void } | null };
type Show = (toast: Omit<Toast, "id" | "action"> & { action?: Toast["action"] }) => void;

const ToastContext = createContext<Show | null>(null);
const VISIBLE_MS = 6_000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const dismiss = useCallback((id: number) => setToasts((current) => current.filter((toast) => toast.id !== id)), []);
  const show = useCallback<Show>(
    ({ action = null, ...toast }) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-2), { ...toast, action, id }]);
      setTimeout(() => dismiss(id), VISIBLE_MS);
    },
    [dismiss],
  );
  return (
    <ToastContext value={show}>
      {children}
      <div role="status" className="pointer-events-none fixed inset-x-3 bottom-3 z-50 grid justify-items-center gap-2 sm:justify-items-end">
        {toasts.map((toast) => (
          <div key={toast.id} className={`pointer-events-auto flex max-w-sm items-center gap-3 rounded-lg px-4 py-2.5 text-sm shadow-pop ${toast.tone === "error" ? "bg-over-soft text-over-text ring-1 ring-over" : "bg-ink text-on-ink"}`}>
            <span>{toast.message}</span>
            {toast.action && (
              <button
                type="button"
                className="font-semibold underline underline-offset-2"
                onClick={() => {
                  toast.action?.run();
                  dismiss(toast.id);
                }}
              >
                {toast.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext>
  );
}

export function useToast(): Show {
  const show = use(ToastContext);
  if (!show) throw new Error("useToast needs a ToastProvider above it");
  return show;
}
