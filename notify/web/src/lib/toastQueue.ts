import type { ToastItem, ToastType } from '../types/notify';

export const MAX_VISIBLE_TOASTS = 4;
export const DEDUP_WINDOW_MS = 2500;

export function getDefaultToastDuration(type: ToastType): number {
  return type === 'error' ? 5000 : 3500;
}

/**
 * Pure toast queue reducer implementing:
 * - Short-window duplicate deduplication (refreshes timer & increments count)
 * - Maximum 4 stacked toasts (evicts oldest when capacity exceeded)
 * - Type-aware default durations (3500ms normal/success/warning, 5000ms error)
 */
export function enqueueToast(
  current: ToastItem[],
  input: { id: string; type: ToastType; message: string; detail?: string },
  nowMs: number = Date.now()
): ToastItem[] {
  const durationMs = getDefaultToastDuration(input.type);
  const dupIdx = current.findIndex(
    (item) =>
      item.type === input.type &&
      item.message === input.message &&
      nowMs - item.updatedAt <= DEDUP_WINDOW_MS
  );

  if (dupIdx !== -1) {
    const existing = current[dupIdx];
    const refreshed: ToastItem = {
      ...existing,
      detail: input.detail ?? existing.detail,
      count: existing.count + 1,
      durationMs,
      updatedAt: nowMs,
    };
    const without = current.filter((_, idx) => idx !== dupIdx);
    return [refreshed, ...without].slice(0, MAX_VISIBLE_TOASTS);
  }

  const nextItem: ToastItem = {
    id: input.id,
    type: input.type,
    message: input.message,
    detail: input.detail,
    count: 1,
    durationMs,
    createdAt: nowMs,
    updatedAt: nowMs,
  };

  return [nextItem, ...current].slice(0, MAX_VISIBLE_TOASTS);
}

export function dismissToastById(current: ToastItem[], id: string): ToastItem[] {
  return current.filter((item) => item.id !== id);
}
