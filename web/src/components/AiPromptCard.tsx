import React, { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Sparkles } from 'lucide-react';
import type { Locale, ToastType } from '../types/notify';
import { buildAiIntegrationPrompt, type AiPromptMethod } from '../lib/aiPrompts';

interface AiPromptCardProps {
  method: AiPromptMethod;
  locale: Locale;
  origin: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

export function AiPromptCard({
  method,
  locale,
  origin,
  smtpHost,
  smtpPort,
  smtpUser,
  onNotify,
}: AiPromptCardProps) {
  const isEn = locale === 'en-US';
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const spec = buildAiIntegrationPrompt(method, {
    origin,
    lang: isEn ? 'en-US' : 'zh-CN',
    smtpGatewayHost: smtpHost,
    smtpGatewayPort: smtpPort,
    smtpUser,
  });

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(spec.prompt).catch(() => undefined);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
    onNotify('info', isEn ? 'Copied AI integration prompt' : '已复制 AI 对接提示词，可直接粘贴给 Cursor / Claude');
  };

  return (
    <div className="rounded-lg border border-blue-200/80 bg-blue-50/40 p-3.5 dark:border-blue-900/60 dark:bg-blue-950/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-2 text-left text-xs font-semibold text-blue-900 dark:text-blue-200"
        >
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          <span>{spec.title}</span>
        </button>

        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
          {isEn ? 'Copy AI Prompt' : '一键复制 AI 提示词'}
        </button>
      </div>

      {expanded && (
        <pre className="mt-3 max-h-56 overflow-auto rounded-md border border-blue-200/60 bg-white p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
          {spec.prompt}
        </pre>
      )}
    </div>
  );
}
