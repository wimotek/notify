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

export function ThemeSelector({ theme, setTheme, locale, compact = false }: ThemeSelectorProps) {
  const t = getDict(locale);

  const options: Array<{
    mode: ThemeMode;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { mode: 'system', label: t.common.themeSystem, icon: Monitor },
    { mode: 'light', label: t.common.themeLight, icon: Sun },
    { mode: 'dark', label: t.common.themeDark, icon: Moon },
  ];

  return (
    <div
      role="radiogroup"
      aria-label="Theme mode"
      className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100/80 p-0.5 dark:border-slate-700 dark:bg-slate-800/90"
    >
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = theme === opt.mode;
        return (
          <button
            key={opt.mode}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={opt.label}
            title={opt.label}
            onClick={() => setTheme(opt.mode)}
            className={`inline-flex items-center justify-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {!compact && <span className="hidden sm:inline">{opt.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
