import React from 'react';
import { ArrowRight, CheckCircle2, Send, Store, Workflow, XCircle } from 'lucide-react';
import type { DashboardSummary, Locale, SmtpRelay } from '../types/notify';
import { getChannelLabel, getDict } from '../lib/i18n';

interface DashboardViewProps {
  locale: Locale;
  summary: DashboardSummary | null;
  relays: SmtpRelay[];
  onNavigate: (tab: string) => void;
  onQuickTest: () => void;
  sendingQuick: boolean;
}

export function DashboardView({
  locale,
  summary,
  relays,
  onNavigate,
  onQuickTest,
  sendingQuick,
}: DashboardViewProps) {
  const t = getDict(locale);

  if (!summary) {
    return (
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
          ))}
        </div>
      </div>
    );
  }

  const maxHourly = Math.max(1, ...summary.hourlySeries.map((p) => p.delivered + p.failed));
  const maxChannel = Math.max(1, ...summary.channelBreakdown.map((c) => c.count));

  return (
    <div className="space-y-8">
      {/* Header row */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {t.dashboard.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.dashboard.subtitle}</p>
        </div>
        <button
          type="button"
          disabled={sendingQuick}
          onClick={onQuickTest}
          className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <Send className="h-3.5 w-3.5" />
          {sendingQuick ? t.common.loading : t.dashboard.sendQuick}
        </button>
      </div>

      {/* 4-column flat KPI strip */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.kpiSent}</div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
            {summary.totalSent24h.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t.dashboard.kpiSubSent}</div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.kpiRate}</div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-emerald-700 tabular-nums dark:text-emerald-400">
            {summary.successRate.toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t.dashboard.kpiSubRate}</div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.kpiChannels}</div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
            {summary.activeChannels} <span className="text-sm font-normal text-slate-400">/ 10</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t.dashboard.kpiSubChannels}</div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.kpiRelays}</div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
            {summary.healthyRelays} <span className="text-sm font-normal text-slate-400">/ {summary.totalRelays}</span>
          </div>
          <div className="mt-1 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {summary.dailySmtpUsed.toLocaleString()} / {summary.dailySmtpCapacity.toLocaleString()} {t.dashboard.kpiSubToday}
          </div>
        </div>
      </section>

      {/* IFTTT Automation Foundation Quick Strip */}
      <section className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3.5 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
            <Workflow className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            {locale === 'en-US' ? 'Applets & Services' : '应用编排'}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
            {locale === 'en-US'
              ? `${summary.activeApplets ?? 0} Active Applets`
              : `${summary.activeApplets ?? 0} 个运行中应用`}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
            {locale === 'en-US'
              ? `${summary.totalServices ?? 0} Registered Services`
              : `${summary.totalServices ?? 0} 个标准服务`}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
            {locale === 'en-US'
              ? `${summary.appletRunsToday ?? 0} runs today`
              : `今日执行 ${summary.appletRunsToday ?? 0} 次`}
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('services')}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-blue-600 whitespace-nowrap dark:text-slate-300 dark:hover:text-blue-400"
          >
            <Store className="h-3.5 w-3.5" aria-hidden="true" />
            {t.nav.services}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('applets')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap dark:text-blue-400"
          >
            {t.nav.applets}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Middle grid: SMTP Pool Allocation + Channel Mix */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.dashboard.smtpPoolTitle}</h2>
            <button
              type="button"
              onClick={() => onNavigate('smtp')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap dark:text-blue-400"
            >
              {t.nav.smtp}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-5 divide-y divide-slate-100 dark:divide-slate-800">
            {relays.map((relay) => {
              const limit = relay.dailyLimit > 0 ? relay.dailyLimit : relay.monthlyLimit;
              const used = relay.dailyLimit > 0 ? relay.usedToday : relay.usedThisMonth;
              const period = relay.dailyLimit > 0 ? '/day' : '/mo';
              const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
              const barColor =
                relay.status === 'exhausted' || relay.status === 'degraded'
                  ? 'bg-rose-600 dark:bg-rose-500'
                  : pct >= 85
                    ? 'bg-amber-500'
                    : 'bg-blue-600 dark:bg-blue-500';
              const statusTextClass =
                relay.status === 'healthy'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : relay.status === 'degraded'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-rose-700 dark:text-rose-400';

              return (
                <div key={relay.id} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{relay.name}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">P{relay.priority}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className={`font-medium ${statusTextClass}`}>
                        {relay.status === 'healthy'
                          ? t.common.healthy
                          : relay.status === 'degraded'
                            ? t.common.degraded
                            : relay.status === 'exhausted'
                              ? t.common.exhausted
                              : t.common.disabled}
                      </span>
                    </div>
                    <span className="font-mono text-slate-700 tabular-nums dark:text-slate-300">
                      {used.toLocaleString()} / {limit > 0 ? limit.toLocaleString() : t.smtp.unlimited}
                      {limit > 0 ? period : ''} ({pct}%)
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className={`h-full rounded-full transition-all duration-300 ${barColor}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Compact 24h bar cadence */}
          <div className="mt-6 border-t border-slate-100 pt-5 dark:border-slate-800">
            <div className="mb-3 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>{t.dashboard.cadenceTitle}</span>
              <span className="font-mono tabular-nums">{t.dashboard.cadenceLegend}</span>
            </div>
            <div className="grid grid-cols-6 items-end gap-3 pt-2" style={{ height: 92 }}>
              {summary.hourlySeries.map((pt) => {
                const hPct = Math.max(10, Math.round((pt.delivered / maxHourly) * 100));
                return (
                  <div key={pt.hour} className="flex h-full flex-col items-center justify-end gap-1.5">
                    <div className="flex w-full flex-1 items-end justify-center">
                      <div
                        className="w-full max-w-[36px] rounded-t bg-blue-600/85 dark:bg-blue-500/85"
                        style={{ height: `${hPct}%` }}
                        title={`${pt.hour}: ${pt.delivered} delivered, ${pt.failed} failed`}
                      />
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      {pt.hour}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.dashboard.channelMix}</h2>
            <button
              type="button"
              onClick={() => onNavigate('channels')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap dark:text-blue-400"
            >
              {t.nav.channels}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-5 space-y-4">
            {summary.channelBreakdown.map((item) => {
              const pct = Math.max(6, Math.round((item.count / maxChannel) * 100));
              return (
                <div key={item.type}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {getChannelLabel(item.type, locale)}
                    </span>
                    <span className="font-mono text-slate-600 tabular-nums dark:text-slate-400">
                      {item.count.toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-slate-800 dark:bg-slate-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Recent Delivery Table */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.dashboard.recentLogs}</h2>
          <button
            type="button"
            onClick={() => onNavigate('logs')}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap dark:text-blue-400"
          >
            {t.dashboard.viewAllLogs}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-6 py-3 font-medium whitespace-nowrap">{t.logs.colTime}</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">{t.logs.colTitle}</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">{t.logs.colChannel}</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">{t.logs.colSource}</th>
                <th className="px-6 py-3 text-right font-medium whitespace-nowrap">{t.logs.colStatus}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {summary.recentLogs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-6 py-3 font-mono text-slate-500 tabular-nums whitespace-nowrap dark:text-slate-400">
                    {new Date(log.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{log.title}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {log.recipient} · {log.groupName}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                    <div>{getChannelLabel(log.channelUsed, locale)}</div>
                    {log.smtpRelayUsed && (
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{log.smtpRelayUsed}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600 uppercase dark:text-slate-400">{log.source}</td>
                  <td className="px-6 py-3 text-right whitespace-nowrap">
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
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
