import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastItem, ToastType } from '../types/notify';

interface ToastCardProps {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}

const STYLE_BY_TYPE: Record<
  ToastType,
  {
    icon: React.ComponentType<{ className?: string }>;
    iconClass: string;
    ringClass: string;
  }
> = {
  success: {
    icon: CheckCircle2,
    iconClass: 'text-emerald-600 dark:text-emerald-400',
    ringClass: 'border-emerald-200/90 dark:border-emerald-800/70',
  },
  error: {
    icon: XCircle,
    iconClass: 'text-rose-600 dark:text-rose-400',
    ringClass: 'border-rose-200/90 dark:border-rose-800/70',
  },
  warning: {
    icon: AlertTriangle,
    iconClass: 'text-amber-600 dark:text-amber-400',
    ringClass: 'border-amber-200/90 dark:border-amber-800/70',
  },
  info: {
    icon: Info,
    iconClass: 'text-blue-600 dark:text-blue-400',
    ringClass: 'border-blue-200/90 dark:border-blue-800/70',
  },
};

function ToastCard({ toast, onDismiss }: ToastCardProps) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(toast.durationMs);
  const lastStartRef = useRef(Date.now());

  // Reset countdown when duplicate toast refreshes updatedAt
  useEffect(() => {
    remainingRef.current = toast.durationMs;
    lastStartRef.current = Date.now();
  }, [toast.updatedAt, toast.durationMs]);

  useEffect(() => {
    if (paused) return;
    lastStartRef.current = Date.now();
    const timer = window.setTimeout(() => {
      onDismiss(toast.id);
    }, Math.max(250, remainingRef.current));

    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - lastStartRef.current;
      remainingRef.current = Math.max(250, remainingRef.current - elapsed);
    };
  }, [paused, toast.id, toast.updatedAt, onDismiss]);

  const meta = STYLE_BY_TYPE[toast.type];
  const Icon = meta.icon;

  return (
    <div
      role="status"
      aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={`pointer-events-auto flex w-80 max-w-[calc(100vw-2rem)] items-start gap-3 rounded-lg border bg-white/95 p-3.5 text-slate-900 shadow-lg shadow-slate-900/10 backdrop-blur transition-all duration-200 dark:bg-slate-900/95 dark:text-slate-100 dark:shadow-black/40 ${meta.ringClass}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${meta.iconClass}`} aria-hidden="true" />
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex items-center gap-2">
          <p className="font-medium leading-snug text-slate-900 dark:text-slate-100">{toast.message}</p>
          {toast.count > 1 && (
            <span className="shrink-0 font-mono text-xs text-slate-500 dark:text-slate-400">
              ×{toast.count}
            </span>
          )}
        </div>
        {toast.detail && (
          <p className="mt-0.5 break-words text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {toast.detail}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Close notification"
        className="shrink-0 rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  return (
    <div
      aria-label="Notifications"
      className="pointer-events-none fixed top-16 right-4 z-50 flex flex-col gap-2.5 max-sm:left-1/2 max-sm:right-auto max-sm:-translate-x-1/2"
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
