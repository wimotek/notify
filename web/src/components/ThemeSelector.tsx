import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import type { Locale, ThemeMode } from '../types/notify';
import { getDict } from '../lib/i18n';

interface ThemeSelectorProps {
  theme: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  locale: Locale;
  compact?: boolean;
}

const CYCLE_ORDER: ThemeMode[] = ['system', 'light', 'dark'];

export function ThemeSelector({ theme, setTheme, locale }: ThemeSelectorProps) {
  const t = getDict(locale);
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja-JP';

  const meta: Record<ThemeMode, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
    system: { label: t.common.themeSystem, icon: Monitor },
    light: { label: t.common.themeLight, icon: Sun },
    dark: { label: t.common.themeDark, icon: Moon },
  };

  const currentIndex = CYCLE_ORDER.indexOf(theme);
  const nextMode = CYCLE_ORDER[(currentIndex + 1) % CYCLE_ORDER.length];
  const CurrentIcon = meta[theme].icon;
  const currentLabel = meta[theme].label;
  const nextLabel = meta[nextMode].label;

  const tooltip = isZh
    ? `主题：${currentLabel}（点击切换为${nextLabel}）`
    : isJa
      ? `テーマ: ${currentLabel}（クリックで${nextLabel}）`
      : `Theme: ${currentLabel} (click to switch to ${nextLabel})`;

  return (
    <button
      type="button"
      onClick={() => setTheme(nextMode)}
      aria-label={tooltip}
      title={tooltip}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
    >
      <CurrentIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
    </button>
  );
}
