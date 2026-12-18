import React, { useState } from 'react';
import { Copy, Play, Terminal } from 'lucide-react';
import type { ChannelType, Locale, ToastType } from '../types/notify';
import { getChannelLabel, getDict } from '../lib/i18n';
import { apiRequest, ApiError } from '../lib/api';

interface PlaygroundViewProps {
  locale: Locale;
  onRefresh: () => Promise<void>;
  onNotify: (type: ToastType, message: string, detail?: string) => void;
}

const CHANNEL_OPTIONS: ChannelType[] = [
  'smtp',
  'wecom',
  'dingtalk',
  'feishu',
  'telegram',
  'webhook',
  'slack',
  'bark',
  'pushplus',
  'webpush',
];

const MCP_PRESETS = {
  initialize: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, null, 2),
  listTools: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, null, 2),
  sendNotification: JSON.stringify(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'send_notification',
        arguments: {
          title: 'MCP Alert: Queue Depth Spike',
          content: 'Worker pool latency exceeded 350ms; dispatched via notify MCP tool.',
          priority: 'high',
          recipient: 'sre@acme-sme.io',
          channels: ['smtp'],
        },
      },
    },
    null,
    2
  ),
  smtpStatus: JSON.stringify(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'get_smtp_pool_status', arguments: {} },
    },
    null,
    2
  ),
  groupQuota: JSON.stringify(
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'check_group_quota', arguments: {} },
    },
    null,
    2
  ),
};

export function PlaygroundView({ locale, onRefresh, onNotify }: PlaygroundViewProps) {
  const t = getDict(locale);
  const isEn = locale === 'en-US';
  const [mode, setMode] = useState<'sendkey' | 'rest' | 'smtp_inbound' | 'mcp'>('sendkey');
  const [skKeyInput, setSkKeyInput] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('zabbix@internal.local');
  const [smtpFromName, setSmtpFromName] = useState('Zabbix Server');

  // REST state
  const [title, setTitle] = useState('Production TLS Certificate Check');
  const [content, setContent] = useState('Automated health verification via notify dispatch API with SMTP failover.');
  const [recipient, setRecipient] = useState('ops-lead@acme-sme.io');
  const [priority, setPriority] = useState<'low' | 'normal' | 'high' | 'critical'>('high');
  const [selectedChannels, setSelectedChannels] = useState<ChannelType[]>(['smtp']);
  const [restError, setRestError] = useState<string | null>(null);

  // MCP state
  const [mcpPayload, setMcpPayload] = useState(MCP_PRESETS.sendNotification);
  const [mcpError, setMcpError] = useState<string | null>(null);

  // Shared response output
  const [responseJson, setResponseJson] = useState<string>('');
  const [running, setRunning] = useState(false);

  const toggleChannel = (ch: ChannelType) => {
    setSelectedChannels((prev) => (prev.includes(ch) ? prev.filter((x) => x !== ch) : [...prev, ch]));
  };

  const handleSendRest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) {
      setRestError('Title and content are required');
      return;
    }
    setRestError(null);
    setRunning(true);
    try {
      const res = await apiRequest<{ ok: boolean; logs: Array<{ smtpRelayUsed?: string; channelUsed: string }> }>(
        '/api/v1/notify',
        {
          method: 'POST',
          body: {
            title: title.trim(),
            content: content.trim(),
            recipient: recipient.trim() || undefined,
            priority,
            channels: selectedChannels.length ? selectedChannels : undefined,
          },
        }
      );
      setResponseJson(JSON.stringify(res, null, 2));
      const relayNote = res.logs[0]?.smtpRelayUsed ? ` via ${res.logs[0].smtpRelayUsed}` : '';
      onNotify('success', `Dispatched ${res.logs.length} notification(s)${relayNote}`);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Dispatch failed';
      setRestError(msg);
      setResponseJson(JSON.stringify(err instanceof ApiError ? err.payload : { error: msg }, null, 2));
      onNotify('error', msg);
    } finally {
      setRunning(false);
    }
  };

  const handleRunMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsed: unknown;
    try {
      parsed = JSON.parse(mcpPayload);
    } catch {
      setMcpError('Invalid JSON payload');
      return;
    }
    setMcpError(null);
    setRunning(true);
    try {
      const res = await apiRequest<unknown>('/api/mcp', { method: 'POST', body: parsed });
      setResponseJson(JSON.stringify(res, null, 2));
      onNotify('success', 'MCP JSON-RPC 2.0 call completed');
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'MCP call failed';
      setMcpError(msg);
      onNotify('error', msg);
    } finally {
      setRunning(false);
    }
  };

  const handleSendSendKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeKey = skKeyInput.trim();
    if (!activeKey) {
      setRestError(
        isEn
          ? 'Paste a Push Key created in My Push Portal (keys are shown once on creation).'
          : '请粘贴在「我的推送中心」生成时显示的 Push Key（密钥仅在创建时显示一次）'
      );
      return;
    }
    setRestError(null);
    setRunning(true);
    try {
      const resp = await fetch(`/send/${encodeURIComponent(activeKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          desp: content.trim(),
          priority,
          recipient: recipient.trim() || undefined,
          channels: selectedChannels.length ? selectedChannels : undefined,
        }),
      });
      const res = (await resp.json()) as { ok?: boolean; error?: string; logs?: Array<{ smtpRelayUsed?: string }> };
      setResponseJson(JSON.stringify(res, null, 2));
      if (!resp.ok) throw new Error(res.error || 'SendKey push failed');
      onNotify('success', `SendKey pushed (${res.logs?.length || 1} channel(s))`);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SendKey push failed';
      setRestError(msg);
      onNotify('error', msg);
    } finally {
      setRunning(false);
    }
  };

  const handleSendSmtpInbound = async (e: React.FormEvent) => {
    e.preventDefault();
    setRestError(null);
    setRunning(true);
    try {
      const res = await apiRequest<{ ok: boolean; queueItem: { id: string; relayUsed?: string } }>(
        '/api/v1/smtp-inbound/submit',
        {
          method: 'POST',
          body: {
            clientApp: 'Playground SMTP Client',
            clientFrom: smtpFrom.trim(),
            clientFromName: smtpFromName.trim() || undefined,
            to: recipient.trim() || 'ops-lead@acme-sme.io',
            subject: title.trim(),
            body: content.trim(),
            processImmediately: true,
          },
        }
      );
      setResponseJson(JSON.stringify(res, null, 2));
      onNotify('success', `SMTP Queued & Delivered (${res.queueItem.id})`, res.queueItem.relayUsed);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'SMTP inbound submit failed';
      setRestError(msg);
      onNotify('error', msg);
    } finally {
      setRunning(false);
    }
  };

  const activeSk = (skKeyInput || 'ntf_push_your_key').trim();
  const curlExample =
    mode === 'sendkey'
      ? `curl -G "${window.location.origin}/send/${activeSk}" \\\n  --data-urlencode "title=${title}" \\\n  --data-urlencode "content=${content}"`
      : mode === 'smtp_inbound'
        ? `curl -X POST "${window.location.origin}/api/v1/smtp-inbound/submit" \\\n  -H "Content-Type: application/json" \\\n  -H "X-API-Key: ntf_api_your_api_key" \\\n  -d '${JSON.stringify({ clientApp: 'Zabbix', clientFrom: smtpFrom, to: recipient, subject: title, body: content })}'`
        : `curl -X POST "${window.location.origin}/api/v1/notify" \\\n  -H "Content-Type: application/json" \\\n  -H "X-API-Key: ntf_api_your_api_key" \\\n  -d '${JSON.stringify({
            title,
            content,
            priority,
            recipient,
            channels: selectedChannels,
          })}'`;

  const inputBase =
    'ergo-input block rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          {t.playground.title}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.playground.subtitle}</p>
      </div>

      {/* Mode Switcher */}
      <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
        {(
          [
            { id: 'sendkey', label: isEn ? 'Push Key Webhook' : 'Push Key 推送链接' },
            { id: 'smtp_inbound', label: isEn ? 'SMTP Inbound Queue' : 'SMTP 入站中继' },
            { id: 'rest', label: t.playground.tabRest },
            { id: 'mcp', label: t.playground.tabMcp },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMode(tab.id)}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
              mode === tab.id
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          {mode !== 'mcp' ? (
            <form
              onSubmit={
                mode === 'sendkey'
                  ? handleSendSendKey
                  : mode === 'smtp_inbound'
                    ? handleSendSmtpInbound
                    : handleSendRest
              }
              className="space-y-4"
            >
              {mode === 'sendkey' && (
                <div>
                  <label htmlFor="pg-sk" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Push Key (/send/:pushKey)
                  </label>
                  <input
                    id="pg-sk"
                    type="text"
                    value={skKeyInput}
                    onChange={(e) => setSkKeyInput(e.target.value)}
                    placeholder="ntf_push_..."
                    className={`${inputBase} font-mono`}
                  />
                </div>
              )}

              {mode === 'smtp_inbound' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="pg-smtp-from" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {isEn ? 'Client Original From' : '客户端原始 From 邮箱'}
                    </label>
                    <input
                      id="pg-smtp-from"
                      type="email"
                      value={smtpFrom}
                      onChange={(e) => setSmtpFrom(e.target.value)}
                      className={`${inputBase} font-mono`}
                    />
                  </div>
                  <div>
                    <label htmlFor="pg-smtp-from-name" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {isEn ? 'Client Display Name' : '客户端发件人显示名'}
                    </label>
                    <input
                      id="pg-smtp-from-name"
                      type="text"
                      value={smtpFromName}
                      onChange={(e) => setSmtpFromName(e.target.value)}
                      className={inputBase}
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="pg-title" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.playground.sendTitle}
                </label>
                <input
                  id="pg-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className={inputBase}
                />
              </div>

              <div>
                <label htmlFor="pg-content" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.playground.sendContent}
                </label>
                <textarea
                  id="pg-content"
                  rows={3}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className={inputBase}
                />
              </div>

              <div>
                <label htmlFor="pg-recipient" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.playground.sendRecipient}
                </label>
                <input
                  id="pg-recipient"
                  type="text"
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  className={`${inputBase} font-mono`}
                />
              </div>

              <div>
                <label htmlFor="pg-priority" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.playground.sendPriority}
                </label>
                <select
                  id="pg-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as 'low' | 'normal' | 'high' | 'critical')}
                  className={inputBase}
                >
                  <option value="low">low</option>
                  <option value="normal">normal</option>
                  <option value="high">high</option>
                  <option value="critical">critical</option>
                </select>
              </div>

              <div>
                <div className="mb-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.playground.sendChannels}
                </div>
                <div className="flex flex-wrap gap-2">
                  {CHANNEL_OPTIONS.map((ch) => {
                    const active = selectedChannels.includes(ch);
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => toggleChannel(ch)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {getChannelLabel(ch, locale)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {restError && <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">{restError}</p>}

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={running}
                  className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5" />
                  {running ? t.common.loading : t.playground.execute}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleRunMcp} className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['initialize', 'initialize'],
                    ['listTools', 'tools/list'],
                    ['sendNotification', 'call: send_notification'],
                    ['smtpStatus', 'call: get_smtp_pool_status'],
                    ['groupQuota', 'call: check_group_quota'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setMcpPayload(MCP_PRESETS[key])}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="mcp-json" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  POST /api/mcp (JSON-RPC 2.0)
                </label>
                <textarea
                  id="mcp-json"
                  rows={12}
                  value={mcpPayload}
                  onChange={(e) => setMcpPayload(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                {mcpError && <p role="alert" className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">{mcpError}</p>}
              </div>

              <button
                type="submit"
                disabled={running}
                className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
              >
                <Terminal className="h-3.5 w-3.5" />
                {running ? t.common.loading : 'Execute MCP Request'}
              </button>
            </form>
          )}
        </section>

        {/* Right column: Live Response + cURL snippet */}
        <section className="space-y-6 lg:col-span-5">
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">{t.playground.responseTitle}</h2>
              {responseJson && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(responseJson);
                    onNotify('info', t.common.copied);
                  }}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  <Copy className="h-3 w-3" />
                  {t.common.copy}
                </button>
              )}
            </div>
            <pre className="mt-3 max-h-72 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
              {responseJson || '// Execute a REST or MCP call to inspect live routing & SMTP failover attempts.'}
            </pre>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">cURL Quickstart</h2>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(curlExample);
                  onNotify('info', t.common.copied);
                }}
                className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-700 dark:text-blue-400"
              >
                <Copy className="h-3 w-3" />
                {t.common.copy}
              </button>
            </div>
            <pre className="mt-3 overflow-x-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
              {curlExample}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
