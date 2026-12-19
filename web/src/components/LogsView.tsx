import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Search, XCircle } from 'lucide-react';
import type { DeliveryLog, Locale } from '../types/notify';
import { getChannelLabel, getDict } from '../lib/i18n';

interface LogsViewProps {
  locale: Locale;
  logs: DeliveryLog[];
}

export function LogsView({ locale, logs }: LogsViewProps) {
  const t = getDict(locale);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'delivered' | 'failed'>('all');
  const [sourceFilter, setSourceFilter] = useState<
    'all' | 'sendkey' | 'webhook' | 'smtp_inbound' | 'api' | 'mcp' | 'test' | 'system_alert'
  >('all');
  const [expandedId, setExpandedId] = useState<string | null>(logs[0]?.id || null);

  const filtered = logs.filter((log) => {
    if (statusFilter !== 'all' && log.status !== statusFilter) return false;
    if (sourceFilter !== 'all' && log.source !== sourceFilter) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      return (
        log.title.toLowerCase().includes(q) ||
        log.recipient.toLowerCase().includes(q) ||
        log.requestId.toLowerCase().includes(q) ||
        (log.sourceTag?.toLowerCase().includes(q) ?? false) ||
        (log.smtpRelayUsed?.toLowerCase().includes(q) ?? false)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          {t.logs.title}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.logs.subtitle}</p>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label={t.common.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.common.search}
            className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
            {(['all', 'delivered', 'failed'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  statusFilter === s
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                {s === 'all' ? t.common.all : s === 'delivered' ? t.common.delivered : t.common.failed}
              </button>
            ))}
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
            {(['all', 'sendkey', 'webhook', 'smtp_inbound', 'api', 'mcp', 'test', 'system_alert'] as const).map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium uppercase whitespace-nowrap ${
                  sourceFilter === src
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                {src === 'all' ? t.common.all : src.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Logs table with expandable attempt trace */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full min-w-[740px] text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <th className="w-8 px-3 py-3" />
              <th className="px-3 py-3 font-medium whitespace-nowrap">{t.logs.colTime}</th>
              <th className="px-3 py-3 font-medium whitespace-nowrap">{t.logs.colSource}</th>
              <th className="px-4 py-3 font-medium whitespace-nowrap">{t.logs.colTitle}</th>
              <th className="px-4 py-3 font-medium whitespace-nowrap">{t.logs.colChannel}</th>
              <th className="px-3 py-3 text-right font-medium whitespace-nowrap">{t.logs.colAttempts}</th>
              <th className="px-5 py-3 text-right font-medium whitespace-nowrap">{t.logs.colStatus}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-6 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  {t.common.noData}
                </td>
              </tr>
            ) : (
              filtered.map((log) => {
                const open = expandedId === log.id;
                return (
                  <React.Fragment key={log.id}>
                    <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-3">
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={`Toggle trace for ${log.requestId}`}
                          onClick={() => setExpandedId(open ? null : log.id)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </button>
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-500 tabular-nums whitespace-nowrap dark:text-slate-400">
                        {new Date(log.createdAt).toLocaleString([], {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                      <td className="px-3 py-3 font-mono uppercase text-slate-600 dark:text-slate-400">
                        <div>{log.source}</div>
                        {log.sourceTag && (
                          <div className="text-[10px] normal-case text-slate-400">{log.sourceTag}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{log.title}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {log.recipient} · {log.groupName} · <span className="font-mono">{log.requestId}</span>
                          {log.matchedRuleNames && log.matchedRuleNames.length > 0 && (
                            <span className="ml-1.5 text-blue-600 dark:text-blue-400">
                              · 规则: {log.matchedRuleNames.join(', ')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                        <div>{getChannelLabel(log.channelUsed, locale)}</div>
                        {log.smtpRelayUsed && (
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{log.smtpRelayUsed}</div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {log.attempts.length}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            log.status === 'delivered'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {log.status === 'delivered' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          {log.status === 'delivered' ? t.common.delivered : t.common.failed}
                        </span>
                      </td>
                    </tr>
                    {open && (
                      <tr className="bg-slate-50/80 dark:bg-slate-950/60">
                        <td colSpan={7} className="px-8 py-4">
                          <div className="mb-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {t.logs.traceTitle} — {log.requestId}
                          </div>
                          <p className="mb-3 text-xs text-slate-600 dark:text-slate-400">{log.content}</p>
                          {log.senderRewrite && (
                            <div className="mb-3 rounded-md border border-slate-200 bg-white px-3 py-2 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                              <span className="font-semibold text-slate-800 dark:text-slate-200">Sender Rewrite ({log.senderRewrite.mode}): </span>
                              {log.senderRewrite.clientFrom} → <span className="text-blue-700 dark:text-blue-400">{log.senderRewrite.headerFrom}</span>
                              {log.senderRewrite.replyTo ? ` | Reply-To: ${log.senderRewrite.replyTo}` : ''}
                            </div>
                          )}
                          <div className="space-y-2">
                            {log.attempts.map((a) => (
                              <div
                                key={`${log.id}-${a.attempt}`}
                                className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-2 text-xs last:border-0 last:pb-0 dark:border-slate-800"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono font-semibold text-slate-600 tabular-nums dark:text-slate-400">
                                    #{a.attempt}
                                  </span>
                                  <span className="font-mono text-slate-800 dark:text-slate-200">{a.target}</span>
                                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                                  <span className="text-slate-600 dark:text-slate-400">{a.detail}</span>
                                </div>
                                <div className="flex items-center gap-3 font-mono tabular-nums">
                                  <span className="text-slate-500 dark:text-slate-400">{a.latencyMs}ms</span>
                                  <span
                                    className={
                                      a.status === 'success'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : a.status === 'skipped_quota' || a.status === 'retrying'
                                          ? 'text-amber-700 dark:text-amber-400'
                                          : 'text-rose-700 dark:text-rose-400'
                                    }
                                  >
                                    {a.status}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
